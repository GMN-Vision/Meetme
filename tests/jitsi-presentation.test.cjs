const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const load = require('./load-typescript.cjs');

test('uploaded videos use the joined room, native playback and safe URLs; listeners detach on leave', async t => {
  const previousWindow = global.window, previousDocument = global.document;
  const browser = new EventTarget();
  browser.location = { origin: 'https://app.example.com', hostname: 'app.example.com' };
  browser.documentPictureInPicture = {};
  global.window = browser;
  global.document = {};
  t.after(() => { global.window = previousWindow; global.document = previousDocument; });
  const calls = [], listeners = new Map();
  const documents = [], screenRequests = [];
  browser.open = () => { throw new Error('Presenting must stay in the meeting tab'); };
  const api = {
    getSupportedCommands: () => ['showPiP', 'hidePiP'],
    executeCommand: (...args) => calls.push(args),
    addEventListener: (name, listener) => listeners.set(name, listener),
    removeListener: (name, listener) => { if (listeners.get(name) === listener) listeners.delete(name); },
  };
  const Component = load('components/JitsiPresentationControls.tsx').default;
  const { JITSI_PRESENT_EVENT } = load('lib/jitsi-features.ts');
  let view;
  await act(async () => { view = create(React.createElement(Component, {
    api, meetingId: 'room', isHost: true, onDocumentRequested: async path => { documents.push(path); },
    onScreenRequested: () => screenRequests.push('requested'),
  })); });
  const present = (meetingId, name = 'clip.mp4') => {
    const event = new Event(JITSI_PRESENT_EVENT, { cancelable: true });
    event.detail = { meetingId, path: 'local/room/a b&video', name };
    browser.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(present('room'), false, 'prejoin cannot present');
  act(() => listeners.get('videoConferenceJoined')());
  assert.equal(present('other'), false, 'other rooms cannot present');
  act(() => assert.equal(present('room'), true));
  await act(async () => { view.update(React.createElement(Component, {
    api, meetingId: 'room', isHost: true, onDocumentRequested: async path => { documents.push(path); },
    onScreenRequested: () => screenRequests.push('requested'),
  })); });
  const media = new URL(calls[0][1]);
  assert.equal(media.origin, browser.location.origin);
  assert.equal(media.searchParams.get('path'), 'local/room/a b&video');
  assert.equal(media.searchParams.get('preview'), '1');
  assert.deepEqual(calls[1], ['setTileView', false]);
  for (const name of ['sound.MP3', 'music.m4a', 'voice.wav']) {
    act(() => assert.equal(present('room', name), true));
    assert.equal(calls.at(-2)[0], 'startShareVideo');
  }
  for (const name of ['image.PNG', 'slides.ppt', 'slides.PPTX', 'notes.pdf']) {
    act(() => assert.equal(present('room', name), true));
    assert.equal(documents.at(-1), 'local/room/a b&video');
  }
  act(() => listeners.get('toolbarButtonClicked')({ key: 'desktop' }));
  assert.deepEqual(screenRequests, ['requested'], 'screen sharing asks the room for permission');
  assert.equal(calls.some(([command]) => command === 'toggleShareScreen'), false);
  act(() => listeners.get('toolbarButtonClicked')({ key: 'camera' }));
  assert.equal(calls.at(-1)[0], 'toggleVideo', 'the camera button uses the Jitsi mute command');
  assert.equal(view.toJSON(), null, 'presentation integration adds no toolbar or help panel');
  act(() => listeners.get('readyToClose')());
  assert.equal(present('room'), false, 'closed conferences cannot present');
  act(() => view.unmount());
  assert.equal(listeners.size, 0);
  assert.equal(present('room'), false);
});

test('an older Jitsi API adds no extra controls or server compatibility message', async t => {
  const previousWindow = global.window, previousDocument = global.document;
  let view;
  global.window = new EventTarget();
  global.document = { pictureInPictureEnabled: true };
  t.after(() => { if (view) act(() => view.unmount()); global.window = previousWindow; global.document = previousDocument; });
  const Component = load('components/JitsiPresentationControls.tsx').default;
  await act(async () => { view = create(React.createElement(Component, { meetingId: 'room', api: {
    getSupportedCommands: () => [], addEventListener: () => {}, removeListener: () => {},
  } })); });
  assert.equal(view.toJSON(), null);
});
