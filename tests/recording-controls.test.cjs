const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const load = require('./load-typescript.cjs');

test('recording controls start once, stop once, and show the resulting status', async t => {
  const { useRecording } = load('hooks/useRecording.ts');
  let serverStatus = 'idle';
  const requests = [];
  t.mock.method(global, 'fetch', async (url, options = {}) => {
    const path = String(url);
    if (path.endsWith('/start')) {
      requests.push('start');
      serverStatus = 'recording';
    } else if (path.endsWith('/stop')) {
      requests.push('stop');
      serverStatus = 'processing';
    }
    return Response.json({
      canRecord: true,
      canStop: serverStatus === 'recording',
      recording: serverStatus === 'idle' ? null : { status: serverStatus, startedAt: new Date().toISOString() },
    });
  });
  let recording;
  function Harness() {
    recording = useRecording('room');
    return React.createElement('div', null, recording.status);
  }
  let view;
  t.after(() => { if (view) act(() => view.unmount()); });
  await act(async () => { view = create(React.createElement(Harness)); });
  assert.equal(recording.canRecord, true);
  await act(async () => { await Promise.all([recording.startRecording('room'), recording.startRecording('room')]); });
  assert.deepEqual(requests, ['start']);
  assert.equal(recording.status, 'recording');
  assert.equal(recording.canStop, true);
  await act(async () => { await Promise.all([recording.stopRecording('room'), recording.stopRecording('room')]); });
  assert.deepEqual(requests, ['start', 'stop']);
  assert.equal(recording.status, 'processing');
  assert.equal(recording.canStop, false);
});

test('recording remains active through intermittent failures, reports sustained loss, and recovers without commands', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 100000 });
  const { useRecording } = load('hooks/useRecording.ts');
  let health = 'ok', polls = 0, recording, view;
  t.mock.method(global, 'fetch', async url => {
    assert.match(String(url), /^\/api\/recording\/status\?/);
    polls++;
    if (health === 'offline') throw new TypeError('offline');
    return Response.json({ recording: { status: 'recording', recordingId: 'one', startedAt: new Date(100000).toISOString() },
      canRecord: true, canStop: true, workerConfirmed: health === 'ok' });
  });
  function Harness() { recording = useRecording('room'); return null; }
  t.after(() => act(() => view.unmount()));
  await act(async () => { view = create(React.createElement(Harness)); });
  const tick = () => act(async () => t.mock.timers.tick(5000));
  for (let i = 0; i < 720; i++) {
    health = i % 30 === 0 ? 'offline' : 'ok';
    await tick();
    assert.equal(recording.recordingId, 'one');
    assert.equal(recording.error, null);
  }
  health = 'worker-unavailable';
  await tick(); await tick(); await tick();
  assert.match(recording.error, /could not be confirmed/);
  assert.equal(recording.isRecording, true);
  health = 'ok'; await tick();
  assert.equal(recording.error, null);
  assert.ok(polls >= 725);
});

test('host status endpoint serves the latest database callback when the worker is unreachable', async () => {
  let healthy = false;
  const saved = { recordingId: 'capture', status: 'recording', hostEmail: 'host@example.test' };
  const { GET } = load('app/api/recording/status/route.ts', {
    '@/lib/auth': { auth: async () => ({ user: { email: saved.hostEmail } }) },
    '@/lib/db': async () => {},
    '@/models/Meeting': { findOne: async () => ({ hostEmail: saved.hostEmail }) },
    '@/models/Recording': { findOne: () => ({ sort: async () => saved }) },
    '@/lib/recording-config': { getRecordingAvailability: () => ({ available: true }) },
    '@/lib/server-recording': {
      refreshRecording: async (recording, readOnly) => {
        assert.equal(readOnly, true);
        if (!healthy) throw new Error('worker offline');
        return { ...recording, status: 'processing' };
      },
      recordingSummary: recording => recording,
    },
  });
  const request = { nextUrl: new URL('https://app/api/recording/status?roomName=room') };
  const response = await GET(request);
  assert.equal(response.status, 200);
  const offline = await response.json();
  assert.equal(offline.workerConfirmed, false);
  assert.equal(offline.recording.status, 'recording');
  healthy = true;
  const restored = await (await GET(request)).json();
  assert.equal(restored.workerConfirmed, true);
  assert.equal(restored.recording.recordingId, 'capture');
  assert.equal(restored.recording.status, 'processing');
});
