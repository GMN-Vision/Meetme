const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const load = require('./load-typescript.cjs');

test('streaming captions publish English and Hindi without a language selector', async t => {
  let receiveCaption, release, view;
  const previous = global.window;
  global.window = new EventTarget();
  t.after(() => { if (view) act(() => view.unmount()); global.window = previous; });
  const sent = [];
  t.mock.method(global, 'fetch', async (_url, options) => {
    if (options.method === 'POST') {
      sent.push(JSON.parse(options.body).text);
      if (sent.length === 1) await new Promise(resolve => { release = resolve; });
    }
    return Response.json({ success: true });
  });
  const { AudioCapture } = load('components/AudioCapture.tsx', {
    '@/components/UpgradeCallout': { isPlanUpgradeError: () => false },
    '@/lib/live-caption-stream': {
      async startLiveCaptionStream(_meetingId, _signal, onCaption) { receiveCaption = onCaption; },
    },
  });
  await act(async () => { view = create(React.createElement(AudioCapture, { meetingId: 'room' })); });
  assert.equal(view.root.findAllByType('select').length, 0);
  await act(async () => view.root.findByType('button').props.onClick());
  const finalCaptions = ['Hello', 'नमस्ते।', 'नमस्ते।'];
  for (const text of finalCaptions) act(() => receiveCaption(text, true));
  await act(async () => { release(); });
  assert.deepEqual(sent, finalCaptions);

  const partial = 'फिर मिलेंगे, see you tomorrow';
  await act(async () => { receiveCaption(partial, false); });
  assert.equal(sent.at(-1), partial);
});

test('recorded-audio captions request automatic language detection', async t => {
  const previousKey = process.env.ASSEMBLYAI_API_KEY;
  process.env.ASSEMBLYAI_API_KEY = 'test-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.ASSEMBLYAI_API_KEY;
    else process.env.ASSEMBLYAI_API_KEY = previousKey;
  });
  const saved = [];
  const { POST } = load('app/api/transcribe-audio/route.ts', {
    '@/lib/membership': {},
    '@/lib/meeting-captions': {
      authorizeCaptionPublisher: async () => ({ free: true, participant: { meeting: {} } }),
      storeCaption: async (_meeting, caption) => saved.push(caption.text),
    },
  });
  let transcriptionRequest;
  const text = 'नमस्ते, welcome to the meeting.';
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url.endsWith('/upload')) return Response.json({ upload_url: 'https://example.test/audio' });
    if (url.endsWith('/transcript')) {
      transcriptionRequest = JSON.parse(options.body);
      return Response.json({ id: 'caption-job' });
    }
    return Response.json({ status: 'completed', text });
  });
  const form = new FormData();
  form.append('meetingId', 'room');
  form.append('audio', new Blob([new Uint8Array(1024)], { type: 'audio/webm' }), 'chunk.webm');
  const response = await POST(new Request('https://meeting.example/api/transcribe-audio', { method: 'POST', body: form }));
  assert.equal(response.status, 200);
  assert.equal(transcriptionRequest.language_detection, true);
  assert.equal(transcriptionRequest.language_code, undefined);
  assert.equal(transcriptionRequest.speech_models[0], 'assemblyai-stt-3-7');
  assert.equal(transcriptionRequest.language_detection_options.on_no_speech_detected, 'fallback');
  assert.deepEqual(saved, [text]);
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

test('the subtitle toggle shows the paused time and resumes with the server balance', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 });
  t.mock.method(performance, 'now', () => Date.now());
  const previous = global.window;
  global.window = new EventTarget();
  let view;
  t.after(() => { if (view) act(() => view.unmount()); global.window = previous; });
  const requests = [];
  t.mock.method(global, 'fetch', async (_url, options) => {
    requests.push({ method: options.method, id: options.headers['X-Subtitle-Session'] });
    return Response.json({ remainingMs: requests.length === 1 ? 600000 : 595000 });
  });
  const { AudioCapture } = load('components/AudioCapture.tsx', {
    '@/components/UpgradeCallout': { isPlanUpgradeError: () => false },
    '@/lib/live-caption-stream': { async startLiveCaptionStream() {} },
  });
  await act(async () => { view = create(React.createElement(AudioCapture, { meetingId: 'review' })); });
  const press = () => act(async () => { await view.root.findByType('button').props.onClick(); });
  const output = text => assert.ok(view.root.findAllByType('div').some(node => node.props.children === text));
  await press();
  output('Free subtitles 10:00 left');
  act(() => t.mock.timers.tick(5000));
  output('Free subtitles 9:55 left');
  await press();
  act(() => t.mock.timers.tick(60000));
  output('Free subtitles 9:55 left · Paused');
  assert.deepEqual(requests.map(({ method }) => method), ['PUT', 'DELETE']);
  assert.equal(requests[0].id, requests[1].id);
  await press();
  output('Free subtitles 9:55 left');
  assert.notEqual(requests[2].id, requests[0].id);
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

test('Free subtitle usage pauses, resumes, and shares one allowance across tabs', async t => {
  let now = Date.UTC(2026, 10, 22, 9);
  const email = 'speaker@example.test';
  t.mock.method(Date, 'now', () => now);
  const windows = new Map();
  const mocks = {
    'next-auth': { getServerSession: async () => ({ user: { email, name: 'Speaker' } }) },
    '@/lib/auth-options': {},
    '@/lib/db': async () => {},
    '@/lib/membership': { requireFeatureAccess: async () => ({ ok: true, subscription: { plan: 'free' } }) },
    '@/lib/meeting-approval-access': { verifyMeetingApprovalToken: async (token, meetingId) => ({
      userEmail: token === 'outsider' ? 'other@example.test' : email,
      participantKey: token,
      meeting: { meetingId },
    }) },
    '@/models/MeetingSubtitleWindow': {
      updateOne: async ({ _id, revision }, { $setOnInsert, $set }) => {
        const saved = windows.get(_id);
        if ($setOnInsert) {
          if (saved) return { upsertedCount: 0 };
          windows.set(_id, $setOnInsert);
          return { upsertedCount: 1 };
        }
        if (saved?.revision !== revision && !(revision?.$exists === false && saved && saved.revision === undefined)) return { modifiedCount: 0 };
        windows.set(_id, { ...saved, ...$set });
        return { modifiedCount: 1 };
      },
      findById: id => ({ lean: async () => windows.get(id) }),
    },
  };
  const { PUT, PATCH, DELETE } = load('app/api/captions/publish/route.ts', mocks);
  const { authorizeCaptionPublisher } = load('lib/meeting-captions.ts', mocks);
  const [first, second, resumed] = Array.from({ length: 3 }, () => crypto.randomUUID());
  const request = (method, sessionId, meetingId = 'review', token = 'joined') => new Request('https://meeting.example/api/captions/publish', {
    method, headers: { Authorization: 'Bearer ' + token, 'X-Subtitle-Session': sessionId }, body: JSON.stringify({ meetingId }),
  });
  const remaining = async response => (await (await response).json()).remainingMs;
  assert.equal(await remaining(PUT(request('PUT', first))), 600000);
  now += 10000;
  assert.equal(await remaining(PUT(request('PUT', second))), 590000);
  assert.equal((await PUT(request('PUT', first, 'review', 'outsider'))).status, 403);
  now += 5000;
  assert.equal(await remaining(DELETE(request('DELETE', first))), 585000);
  assert.equal((await PATCH(request('PATCH', first))).status, 409);
  const queued = { start: now - 1000, end: now - 100 };
  assert.equal((await authorizeCaptionPublisher(request('POST', first), 'review', 'publish', queued)).remainingMs, 585000);
  const afterPause = { start: now, end: now + 1000 };
  assert.equal((await authorizeCaptionPublisher(request('POST', first), 'review', 'publish', afterPause)).response.status, 409);
  now += 10000;
  assert.equal(await remaining(DELETE(request('DELETE', second))), 575000);
  now += 3600000;
  assert.equal(await remaining(PUT(request('PUT', resumed))), 575000);
  assert.equal((await authorizeCaptionPublisher(request('POST', first), 'review')).response.status, 409);
  assert.equal((await authorizeCaptionPublisher(request('POST', first), 'review', 'publish', queued)).response.status, 409);
  for (let elapsed = 0; elapsed < 570000; elapsed += 30000) {
    now += 30000;
    assert.equal((await PATCH(request('PATCH', resumed))).status, 200);
  }
  now += 5000;
  const expired = await authorizeCaptionPublisher(request('POST', resumed), 'review');
  assert.equal(expired.response.status, 402);
  assert.equal((await expired.response.json()).code, 'SUBTITLE_LIMIT_REACHED');

  assert.equal(await remaining(PUT(request('PUT', first, 'next-meeting'))), 600000);
  now += 3600000;
  assert.equal(await remaining(PUT(request('PUT', second, 'next-meeting'))), 555000);

  const legacyId = require('node:crypto').createHash('sha256').update(JSON.stringify(['legacy', email])).digest('hex');
  windows.set(legacyId, { endsAt: new Date(now + 120000) });
  assert.equal(await remaining(PUT(request('PUT', first, 'legacy'))), 120000);
  now += 10000;
  assert.equal(await remaining(DELETE(request('DELETE', first, 'legacy'))), 110000);
  now += 3600000;
  assert.equal(await remaining(PUT(request('PUT', second, 'legacy'))), 110000);

  const simultaneous = await Promise.all([first, second].map(id => PUT(request('PUT', id, 'concurrent'))));
  assert.deepEqual(await Promise.all(simultaneous.map(remaining)), [600000, 600000]);
  assert.equal((await PATCH(request('PATCH', first, 'concurrent'))).status, 200);
  assert.equal((await PATCH(request('PATCH', second, 'concurrent'))).status, 200);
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
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const oldWindow = global.window, oldSocket = global.WebSocket;
  global.window = { location: { search: '' } };
  global.WebSocket = class { constructor() { throw new Error('Blocked by browser'); } };
  let view;
  t.after(() => { if (view) act(() => view.unmount()); global.window = oldWindow; global.WebSocket = oldSocket; });
  const text = 'This long subtitle should wrap across several lines on a phone and stay visible long enough to read the end of the sentence.';
  const event = { type: 'caption', text, speakerId: 'p', timestamp: 7, receivedAt: 70 };
  const last = { ...event, text: 'The next segment arrived in the same poll.', final: true, timestamp: 8 };
  t.mock.method(global, 'fetch', async url => {
    assert.match(url, /^\/api\/captions\/history\?meetingId=review/);
    return Response.json({ captions: [event, { ...event, final: true }, { ...event, final: true }, last] });
  });
  const { CaptionOverlay } = load('components/CaptionOverlay.tsx', {
    '@/lib/meeting-ai-client': { resolveMeetingAiSocketUrl: () => 'ws://example', resolveMeetingAiSocketUrls: () => ['ws://example'] },
    '@/lib/meeting-approval-client': { getMeetingApprovalToken: () => 'joined' },
    'react-dom': { createPortal: node => node },
  });
  const events = [];
  await act(async () => { view = create(React.createElement(CaptionOverlay, { meetingId: 'review', portalTarget: {}, onCaption: e => events.push(e.final) })); });
  assert.deepEqual(events, [false, true, true]);
  act(() => t.mock.timers.tick(4000));
  const subtitle = view.root.findByType('p');
  assert.equal(subtitle.props.children, text + ' ' + last.text);
  assert.doesNotMatch(subtitle.props.className, /line-clamp/);
});
