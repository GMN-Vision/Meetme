# Codex toolkit

This setup was verified on Windows 11 Home, build 26300, with Windows PowerShell 5.1 and the VS Code Codex extension 26.1215.41732. The extension exposes a bundled `codex` executable, version `0.179.0-alpha.5.1`. The Meetme Git root is the Melanam Next.js 14.2.35 App Router project with React 18, TypeScript, Tailwind 3, and npm. Node 24.12.0 and npm 11.6.2 are available. pnpm 12.4.1 is also installed. The repository uses `package-lock.json`.

## Installed and verified

| Component | Location and version | Verification |
| --- | --- | --- |
| Taste | User `~/.agents/skills/design-taste-frontend`, compact release 2.6.0, commit `bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb` | Style selector and browser review ran on a disposable local page at 1440px and 390px. Playwright 1.64.0 and cached Chromium verified keyboard focus and activation separately. |
| ECC | User `~/.agents/skills/{ecc-planning,tdd-workflow,verification-loop,ecc-code-review}`, commit `794513ac4b188d2bca645a9e44e258c89c8ba92e` | The TDD and verification files match upstream. Planning and review are standalone adaptations of ECC's planner and reviewer prompts. The CLI produced a plan and found the seeded regression in a disposable patch. A separate CLI fixture observed one failing test before the fix, then three passing tests with 100% coverage, a passing build script, and a clean diff check. |
| Design and agent guidance | Project [DESIGN.md](../DESIGN.md) and [AGENTS.md](../AGENTS.md). Reference collection commit `f263c872e7ca1d41581cfee762df0017ce9018cc`. | Design guidance checked against the app's styles, tokens, and components. The build and all 117 meeting tests passed. The baseline `npm run lint` exited 1 at the Next.js ESLint setup prompt. |
| FreeLLMAPI | Optional—not configured. Reviewed commit `6bf17754912f280a57b6e24e520f432f62ed10d0`. | No installed gateway, listener on its default ports, or configured FreeLLMAPI credentials were found. The CLI package version 0.8.2 is published. An authenticated request requires an upstream key and the gateway's unified key. |

The standalone skills are shared across projects. The native plugin route documented by Taste and ECC targets the CLI and other supported plugin surfaces. If the shell blocks `npm.ps1`, use `npm.cmd`.

Taste's browser helpers need Node 22+ and Chrome, Edge, or Chromium. Chrome 158 and Edge 159 were already installed. Set `CHROME_PATH` in the current shell only if browser discovery fails. Playwright is already a Meetme dependency and is separate from Taste's browser helpers. The selected ECC workflows need only project tools and normal local commands. No ECC hooks, external tool installers, or integrations were enabled. Codex requires explicit review and trust before non-managed hooks run.

The only Codex setting edited was `[plugins."taste-skill@taste-skill"].enabled`, set to `false` to avoid two active Taste installations. The cached plugin and marketplace registration are available for rollback. The original config is at `~/.codex/config.toml.toolkit-20261219-184607.bak`. Codex still reports a ChatGPT login and uses its configured OpenAI model.

## Post-restart verification

Verified on 2026-12-19 with VS Code extension 26.1215.41732 and its bundled Codex 0.179.0-alpha.5.1. All five toolkit skills appeared in the active IDE thread's skill catalog. A fresh bundled app-server process forced a rescan from both the Meetme root and the Windows temp directory. Both scans returned one enabled user-level entry under `~/.agents/skills` for each skill, without a plugin owner or discovery errors.

| Standalone skill | Available in the IDE thread | Fresh app-server scan |
| --- | --- | --- |
| `design-taste-frontend` | Yes | Enabled |
| `ecc-planning` | Yes | Enabled |
| `tdd-workflow` | Yes | Enabled |
| `verification-loop` | Yes | Enabled |
| `ecc-code-review` | Yes | Enabled |

The ten `taste-style-*` subskills also appeared in both catalogs. The graphical skill picker could not be inspected through Windows UI Automation, so its visual presentation remains unverified.

| Smoke test | Result |
| --- | --- |
| Taste style selection and browser task | Passed on a disposable local checklist. All four keyboard task steps completed at 1440px and 390px, including visible focus and activation. |
| ECC TDD and verification fixture | The expected missing-argument test failed with the original implementation. All 3 tests passed with the fixed implementation at 100% line, branch, and function coverage. The fixture build and diff check also passed. |
| Melanam production build | `npm.cmd run build` passed using `.next-meeting-verification` for build output and generated all 60 static pages. Browserslist reported outdated browser data. |
| Melanam type check | `node_modules/.bin/tsc.cmd --noEmit --incremental false` passed. |
| Melanam meeting suite | `npm.cmd run test:meeting -- --test-reporter=spec` passed all 117 tests with 0 failures and 0 skips. The suite ran without coverage instrumentation. |
| Melanam lint | Blocked. `npm.cmd run lint` exited 1 at Next.js's ESLint setup prompt because the project has no ESLint configuration. |
| Authenticated FreeLLMAPI request | Skipped. The optional gateway requires local setup and credentials. |

Codex reported a ChatGPT login. The current `config.toml` matched the pre-setup backup with only the recorded Taste plugin flag changed. The configured `gpt-6.2-sol` model still uses the default OpenAI provider. This verification changed only this report in the repository.

## Example prompts

- UI · “Read DESIGN.md and use $design-taste-frontend to refine the recordings screen. Keep the controls and meeting behavior, and check keyboard use and narrow layouts.”
- Bug fix · “Use $tdd-workflow to reproduce this failure in the existing meeting tests. Show the failing case, make the smallest fix, and rerun the affected checks.”
- Feature · “Use $ecc-planning to plan an export option, including dependencies, edge cases, and acceptance checks. Then implement the approved scope and use $verification-loop with this project's npm scripts.”
- Review · “Use $ecc-code-review to review the current diff. Report actionable findings with severity, file and line, and observed test evidence.”

## Reuse, update, or remove

- On this computer, open a new project's root and add its own `AGENTS.md` and, for UI work, `DESIGN.md` derived from that project's components and tokens. The skills are already shared across projects.
- On a new computer, install the Codex IDE extension or CLI, Node 22+, and a compatible browser. Reinstall the five skill directories under `~/.agents/skills`. For Taste, unpack the [compact design release](https://github.com/Leonxlnx/taste-skill/releases/tag/v2.6.0). For ECC, copy the two local adapter folders and install the two upstream folders with `$skill-installer` from `affaan-m/ECC`, paths `skills/tdd-workflow` and `skills/verification-loop`, pinned to the recorded commit and targeted at `~/.agents/skills`. Keep the included licenses. Install each project's dependencies using its lockfile.
- To update, stage a new Taste release or pinned ECC revision outside the skill directory, review the manifest and script changes, and back up the current skill folders before replacing them. Review ECC's `agents/planner.md` and `agents/code-reviewer.md` when refreshing the adapters. Repeat discovery and a small smoke test.
- To remove, move only the corresponding skill folders out of `~/.agents/skills` and remove references from this project's `AGENTS.md` if desired. To return to the cached Taste plugin, set its `enabled` flag to `true` after moving the standalone folder. Back up the current config first and preserve any intervening edits.

## Optional FreeLLMAPI setup

1. Install the Windows desktop build from the [upstream releases](https://github.com/tashfeenahmed/freellmapi/releases). Leave **Allow LAN access** off and use the tray dashboard. The desktop default is `http://127.0.0.1:31415`. Confirm it listens on loopback before use.
2. In **Keys**, configure an existing upstream provider credential and enable a supported model in **Fallback Chain**. Obtain the gateway's separate unified API key from the tray or dashboard. Load it into `FREELLMAPI_API_KEY` for the current shell using a local secret store or masked input.
3. Check the Responses route with harmless input before connecting any client. Use the model ID enabled in the dashboard, or `auto` for the configured chain. The following prints only the HTTP status on success.

   ```powershell
   $body = @{ model = 'auto'; input = 'Reply with OK.'; stream = $false } | ConvertTo-Json
   (Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 `
     -Uri 'http://127.0.0.1:31415/v1/responses' -Method Post `
     -Headers @{ Authorization = "Bearer $env:FREELLMAPI_API_KEY" } `
     -ContentType 'application/json' -Body $body).StatusCode
   ```

4. For an opt-in **Codex CLI** session, use `npx freellmapi@0.8.2 launch-codex --url http://127.0.0.1:31415 --model auto`. The launcher supplies a session-level Responses provider override. Close that session and remove the process environment variable with `Remove-Item Env:FREELLMAPI_API_KEY` when finished. Normal IDE and CLI sessions use the existing provider.
5. Adding AI to **Melanam** would be a separate application change. It would require a server-side client, deployment-specific configuration and secrets, and approval for any provider change or paid service. The gateway setup above serves a local Codex CLI session.

[Codex skills](https://learn.chatgpt.com/docs/build-skills) · [Codex hooks](https://learn.chatgpt.com/docs/hooks) · [Taste](https://github.com/Leonxlnx/taste-skill) · [ECC](https://github.com/affaan-m/ECC) · [FreeLLMAPI clients](https://github.com/fayasali/free_api_llms/blob/6bf17754912f280a57b6e24e520f432f62ed10d0/docs/en/clients/01-agent-clients.md)
