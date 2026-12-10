const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const load = require('./load-typescript.cjs');

test('native captions keep every final result while an earlier publish is in flight', async t => {
  let speech, release, view;
  const previous = global.window;
  global.window = { webkitSpeechRecognition: class {
    constructor() { speech = this; }
    start() { this.onstart(); }
    abort() {}
  } };
  t.after(() => { if (view) act(() => view.unmount()); global.window = previous; });
  const sent = [];
  t.mock.method(global, 'fetch', async (_url, options) => {
    if (options.method === 'POST') {
      sent.push(JSON.parse(options.body).text);
      if (sent.length === 1) await new Promise(resolve => { release = resolve; });
    }
    return Response.json({ success: true });
  });
  const { AudioCapture } = load('components/AudioCapture.tsx', { '@/components/UpgradeCallout': { isPlanUpgradeError: () => false } });
  await act(async () => { view = create(React.createElement(AudioCapture, { meetingId: 'room' })); });
  await act(async () => view.root.findByType('button').props.onClick());
  const results = [];
  for (const text of ['Hello', 'Again', 'Again']) {
    results.push({ 0: { transcript: text }, isFinal: true });
    act(() => speech.onresult({ results, resultIndex: results.length - 1 }));
  }
  await act(async () => { release(); });
  assert.deepEqual(sent, ['Hello', 'Again', 'Again']);
});

test('remote caption readers use room authorization and the server-side caption address', async t => {
  const { GET } = load('app/api/captions/history/route.ts', {
    '@/lib/meeting-approval-access': { verifyMeetingApprovalToken: async (token, id) => {
      if (token !== 'joined' || id !== 'review') throw Error();
    } },
    '@/lib/caption-backend': { captionBackendUrl: 'http://internal:4010' },
    '@/lib/meeting-captions': { readRoomCaptions: async () => [] },
  });
  let reads = 0;
  t.mock.method(global, 'fetch', async (url, options) => {
    reads++;
    assert.equal(String(url), 'http://internal:4010/api/rooms/review/captions?after=20');
    assert.equal(options.cache, 'no-store');
    return Response.json({ captions: [{ text: 'Hello' }] });
  });
  const request = token => new Request('https://meeting.example/api/captions/history?meetingId=review&after=20', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal((await GET(request('invalid'))).status, 403);
  const response = await GET(request('joined'));
  assert.deepEqual((await response.json()).captions, [{ text: 'Hello' }]);
  assert.equal(reads, 1);
});

test('room captions remain readable when the optional caption backend is offline', async t => {
  const saved = { type: 'caption', text: 'Saved in the room', final: true, receivedAt: 24 };
  const { GET } = load('app/api/captions/history/route.ts', {
    '@/lib/meeting-approval-access': { verifyMeetingApprovalToken: async () => {} },
    '@/lib/caption-backend': { captionBackendUrl: 'http://internal:4010' },
    '@/lib/meeting-captions': { readRoomCaptions: async (meetingId, after) => {
      assert.equal(meetingId, 'review');
      assert.equal(after, 20);
      return [saved];
    } },
  });
  t.mock.method(global, 'fetch', async () => { throw new Error('Backend offline'); });
  const response = await GET(new Request('https://meeting.example/api/captions/history?meetingId=review&roomAfter=20'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { captions: [], roomCaptions: [saved] });
});

test('a Free account keeps the same ten-minute subtitle deadline across tabs and the server enforces it', async t => {
  let now = Date.UTC(2026, 10, 22, 9);
  let email = 'speaker@example.test';
  t.mock.method(Date, 'now', () => now);
  const windows = new Map();
  const { authorizeCaptionPublisher } = load('lib/meeting-captions.ts', {
    'next-auth': { getServerSession: async () => ({ user: { email, name: 'Speaker' } }) },
    '@/lib/auth-options': {},
    '@/lib/membership': { requireFeatureAccess: async () => ({ ok: true, subscription: { plan: 'free' } }) },
    '@/lib/meeting-approval-access': { verifyMeetingApprovalToken: async (token, meetingId) => ({
      userEmail: token === 'outsider' ? 'other@example.test' : email,
      participantKey: token,
      meeting: { meetingId },
    }) },
    '@/models/MeetingSubtitleWindow': {
      findOneAndUpdate: ({ _id }, { $setOnInsert }) => ({ lean: async () => {
        if (!windows.has(_id)) windows.set(_id, $setOnInsert);
        return windows.get(_id);
      } }),
      findById: id => ({ lean: async () => windows.get(id) }),
    },
  });
  const request = token => new Request('https://meeting.example/api/captions/publish', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal((await authorizeCaptionPublisher(request('first-tab'), 'review', true)).remainingMs, 600000);
  now += 10000;
  assert.equal((await authorizeCaptionPublisher(request('second-tab'), 'review', true)).remainingMs, 590000);
  assert.equal((await authorizeCaptionPublisher(request('outsider'), 'review')).response.status, 403);
  now += 590000;
  const expired = await authorizeCaptionPublisher(request('first-tab'), 'review');
  assert.equal(expired.response.status, 402);
  assert.equal((await expired.response.json()).code, 'SUBTITLE_LIMIT_REACHED');
  assert.equal((await authorizeCaptionPublisher(request('first-tab'), 'next-meeting', true)).remainingMs, 600000);
});

test('whiteboard opens legacy scenes, keeps unsaved edits on failure, and retries close', async t => {
  const oldWindow = global.window, oldDocument = global.document;
  global.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval });
  global.document = new EventTarget();
  let canvas, view, saved, closes = 0, rejectSave = true;
  const mockCanvas = props => {
    canvas = props;
    React.useEffect(() => { props.excalidrawAPI({}); }, []);
    return null;
  };
  t.after(() => { if (view) act(() => view.unmount()); global.window = oldWindow; global.document = oldDocument; });
  t.mock.method(global, 'fetch', async (_url, options) => {
    if (options.method === 'PUT') {
      if (rejectSave) return Response.json({ error: 'offline' }, { status: 503 });
      saved = JSON.parse(options.body);
      return Response.json({ updatedAt: 'v2' });
    }
    return Response.json({ whiteboard: { elements: [{ id: 'old' }], appState: { collaborators: [] } } });
  });
  const { Whiteboard } = load('components/Whiteboard.tsx', { 'next/dynamic': () => mockCanvas, './Loader': { Loader: () => null } });
  await act(async () => { view = create(React.createElement(Whiteboard, { meetingId: 'review', onClose: () => closes++ })); });
  assert.equal(canvas.initialData.appState.collaborators, undefined);
  act(() => canvas.onChange([{ id: 'drawing' }], { collaborators: new Map(), viewBackgroundColor: '#fff' }, {}));
  const close = () => view.root.findByType('button').props.onClick();
  await act(async () => { await close(); });
  assert.equal(closes, 0);
  rejectSave = false;
  await act(async () => { await close(); });
  assert.equal(closes, 1);
  assert.deepEqual(saved.elements, [{ id: 'drawing' }]);
  assert.deepEqual(saved.appState, { viewBackgroundColor: '#fff' });
});

test('blocked WebSockets still deliver partial and final copies through the room history feed', async t => {
  const oldWindow = global.window, oldSocket = global.WebSocket;
  global.window = { location: { search: '' } };
  global.WebSocket = class { constructor() { throw new Error('Blocked by browser'); } };
  let view;
  t.after(() => { if (view) act(() => view.unmount()); global.window = oldWindow; global.WebSocket = oldSocket; });
  const event = { type: 'caption', text: 'Hello', speakerId: 'p', timestamp: 7, receivedAt: 70 };
  t.mock.method(global, 'fetch', async url => {
    assert.match(url, /^\/api\/captions\/history\?meetingId=review/);
    return Response.json({ captions: [event, { ...event, final: true }, { ...event, final: true }] });
  });
  const { CaptionOverlay } = load('components/CaptionOverlay.tsx', {
    '@/lib/meeting-ai-client': { resolveMeetingAiSocketUrl: () => 'ws://example', resolveMeetingAiSocketUrls: () => ['ws://example'] },
    '@/lib/meeting-approval-client': { getMeetingApprovalToken: () => 'joined' },
    'react-dom': { createPortal: node => node },
  });
  const events = [];
  await act(async () => { view = create(React.createElement(CaptionOverlay, { meetingId: 'review', portalTarget: {}, onCaption: e => events.push(e.final) })); });
  assert.deepEqual(events, [false, true]);
});
