#!/usr/bin/env bash
set -Eeuo pipefail
umask 027

root=/opt/melanam
source_repo=https://github.com/GMN-Vision/Meetme.git
public_url=https://melanam.com
port=3104
service=melanam-web
action=${1:-deploy}
retire_legacy=${2:-}

fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ ( $action == deploy || $action == rollback ) && ( -z $retire_legacy || $retire_legacy == --retire-legacy ) && $# -le 2 ]] || fail 'Usage: deploy-melanam [deploy|rollback] [--retire-legacy]'
[[ $EUID == 0 ]] || fail 'Run on the VPS as the owner of the existing root PM2 service.'
for bin in git node npm pm2 flock ss curl; do command -v "$bin" >/dev/null || fail "Missing $bin"; done

mkdir -p "$root/releases" "$root/shared"
exec 9>"$root/shared/deploy.lock"
flock -n 9 || fail 'Another Melanam deploy is in progress.'

listener_pid() {
  ss -H -ltnp "sport = :$1" | sed -n 's/.*pid=\([0-9][0-9]*\).*/\1/p' | sort -u
}

pm2_id_for_pid() {
  pm2 jlist | node -e '
    const fs = require("node:fs");
    const apps = JSON.parse(fs.readFileSync(0, "utf8"));
    const app = apps.find(app => String(app.pid) === process.argv[1] && app.pm2_env.status === "online");
    if (app) process.stdout.write(String(app.pm_id));
  ' "$1"
}

release_for_pid() {
  local release
  release=$(readlink -e "/proc/$1/cwd") || return 1
  [[ $release == "$root/releases/"* && -f $release/.next/BUILD_ID && -f $release/package.json ]] || return 1
  printf '%s\n' "$release"
}

http_ok() {
  [[ $(curl -s --noproxy '*' --max-time 4 -o /dev/null -w '%{http_code}' "$1") == 200 ]]
}

wait_for_app() {
  local url=$1 child=${2:-}
  for ((attempt = 0; attempt < 30; attempt++)); do
    if [[ -n $child ]] && ! kill -0 "$child" 2>/dev/null; then return 1; fi
    if http_ok "$url"; then return 0; fi
    sleep 1
  done
  return 1
}

point_release_link() {
  local name=$1 target=$2
  local swap="$root/shared/.$name-link-$$"
  ln -s "$target" "$swap"
  mv -Tf "$swap" "$root/$name"
}

retire_old_previews() {
  local preview port pid id expected nginx_config
  nginx_config=$(nginx -T 2>/dev/null) || fail 'Nginx configuration could not be checked. Legacy listeners are still running.'
  for preview in '3000 production-20261124-133110' '3101 20261124-122407' '3102 20261124-124531-jHIouA' '3103 20261129-191451'; do
    read -r port expected <<< "$preview"
    if grep -Eq ":${port}([^0-9]|$)" <<< "$nginx_config"; then continue; fi
    pid=$(listener_pid "$port")
    [[ $pid =~ ^[0-9]+$ ]] || continue
    [[ $(release_for_pid "$pid") == "$root/releases/$expected" ]] || continue
    id=$(pm2_id_for_pid "$pid")
    [[ $id =~ ^[0-9]+$ ]] || continue
    printf 'Retiring old Melanam preview on port %s (%s).\n' "$port" "$expected"
    pm2 delete "$id"
  done
  pm2 save
}

old_pid=$(listener_pid "$port")
[[ $old_pid =~ ^[0-9]+$ ]] || fail "Cannot identify the live Melanam process on $port."
old_release=$(release_for_pid "$old_pid") || fail 'The live listener is not a known Melanam release.'
old_id=$(pm2_id_for_pid "$old_pid")
[[ $old_id =~ ^[0-9]+$ ]] || fail 'The live listener is not managed by PM2.'
http_ok "http://127.0.0.1:$port/" && http_ok "$public_url/" || fail 'Production did not pass its baseline health check.'

config="$root/shared/.env.local"
if [[ ! -f $config ]]; then
  [[ -f $old_release/.env.local ]] || fail 'The active release has no .env.local to adopt.'
  install -m 600 "$old_release/.env.local" "$config"
fi

# Keep upload paths independent of the process working directory on every release.
storage_config="$root/shared/file-storage-path"
if [[ ! -s $storage_config ]]; then
  node - "$old_pid" "$old_release" "$config" "$storage_config" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const [pid, release, config, destination] = process.argv.slice(2);
const live = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
const value = live.find(entry => entry.startsWith('FILE_STORAGE_PATH='));
const configured = value?.slice('FILE_STORAGE_PATH='.length) || parseEnv(fs.readFileSync(config, 'utf8')).FILE_STORAGE_PATH;
if (configured?.includes('$')) throw new Error('Set an absolute FILE_STORAGE_PATH before first deployment.');
const storage = path.resolve(release, configured || 'data/meeting-files');
fs.mkdirSync(storage, { recursive: true });
fs.writeFileSync(destination, `${storage}\n`, { mode: 0o600 });
NODE
fi
export FILE_STORAGE_PATH
FILE_STORAGE_PATH=$(<"$storage_config")
[[ $FILE_STORAGE_PATH == /* && -d $FILE_STORAGE_PATH ]] || fail 'Persistent upload storage is unavailable.'

if [[ $action == rollback ]]; then
  new_release=$(readlink -e "$root/previous") || fail 'No previous release has been recorded.'
  [[ $new_release == "$root/releases/"* && $new_release != "$old_release" && -f $new_release/.next/BUILD_ID ]] || fail 'No usable previous release.'
else
  revision=$(git ls-remote "$source_repo" refs/heads/main | cut -f1)
  [[ $revision =~ ^[0-9a-f]{40}$ ]] || fail 'Could not resolve GitHub main.'
  if [[ -f $old_release/.melanam-revision && $(<"$old_release/.melanam-revision") == "$revision" ]]; then
    printf 'Already serving %s on port %s.\n' "${revision:0:7}" "$port"
    if [[ $retire_legacy ]]; then retire_old_previews; fi
    exit 0
  fi
  new_release=$(mktemp -d "$root/releases/main-${revision:0:8}-XXXXXX")
  git clone --quiet --no-tags --depth=1 --branch main "$source_repo" "$new_release"
  actual=$(git -C "$new_release" rev-parse HEAD)
  [[ $actual == "$revision" ]] || fail 'GitHub main advanced during the download. Run deploy again.'
  ln -s "$config" "$new_release/.env.local"
  (cd "$new_release" && npm ci --no-audit --no-fund && NEXT_BUILD_DIR=.next npm run build)
  printf '%s\n' "$actual" >"$new_release/.melanam-revision"
fi

probe_pid=
new_id=
pending="$service-candidate-$$"
switching=0
finish() {
  local status=$?
  trap - EXIT HUP INT TERM
  if [[ -n $probe_pid ]]; then kill "$probe_pid" 2>/dev/null || true; wait "$probe_pid" 2>/dev/null || true; fi
  if (( switching )); then
    printf '\nDeployment failed. Bringing back %s.\n' "$old_release" >&2
    pm2 delete "$pending" || true
    pm2 restart "$old_id" && wait_for_app "http://127.0.0.1:$port/" && http_ok "$public_url/" || printf 'Automatic rollback requires attention.\n' >&2
    point_release_link current "$old_release" || true
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

probe_port=$(node -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });')
(
  cd "$new_release"
  export NODE_ENV=production NEXT_BUILD_DIR=.next
  exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "$probe_port"
) >"$new_release/.deploy-probe.log" 2>&1 &
probe_pid=$!
wait_for_app "http://127.0.0.1:$probe_port/" "$probe_pid" || fail "Candidate failed. See $new_release/.deploy-probe.log on the VPS."
[[ $(listener_pid "$probe_port") == "$probe_pid" ]] || fail 'Another process claimed the candidate port.'
kill "$probe_pid"
wait "$probe_pid" 2>/dev/null || true
probe_pid=

[[ $(listener_pid "$port") == "$old_pid" ]] || fail 'The live process changed during the build.'
# Use a distinct name during the switch so rollback can restart the original
# PM2 process with its original environment and working directory.
switching=1
pm2 stop "$old_id"
NODE_ENV=production NEXT_BUILD_DIR=.next pm2 start "$new_release/node_modules/next/dist/bin/next" \
  --name "$pending" --cwd "$new_release" -- start --hostname 127.0.0.1 --port "$port"
candidate_pid=$(pm2 pid "$pending")
new_id=$(pm2_id_for_pid "$candidate_pid")
[[ $new_id =~ ^[0-9]+$ ]] || fail 'PM2 did not start the new process.'
wait_for_app "http://127.0.0.1:$port/" && [[ $(listener_pid "$port") == "$candidate_pid" ]] && http_ok "$public_url/" || fail 'The new release failed production health checks.'
point_release_link previous "$old_release"
point_release_link current "$new_release"
switching=0

pm2 delete "$old_id"
pm2 save
if [[ $retire_legacy ]]; then retire_old_previews; fi
printf '\nServing %s through %s on localhost:%s.\n' "$new_release" "$public_url" "$port"
