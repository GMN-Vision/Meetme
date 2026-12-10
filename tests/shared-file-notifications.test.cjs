const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const load = require('./load-typescript.cjs');

test('the unread badge follows the displayed file snapshot and panel visibility', async t => {
  const previousWindow = global.window;
  const layout = Object.assign(new EventTarget(), { matches: false });
  global.window = { matchMedia: () => layout };
  let unread = -1, view;
  const Component = load('components/SharedFileNotifications.tsx').default;
  const onUnreadChange = count => { unread = count; };
  const update = (paths, filesOpen = false, legacyAvailable = false) => {
    const node = React.createElement(Component, { files: paths?.map(path => ({ path })) ?? null, filesOpen, legacyAvailable, onUnreadChange });
    act(() => { if (view) view.update(node); else view = create(node); });
  };
  t.after(() => { if (view) act(() => view.unmount()); global.window = previousWindow; });
  update(null);
  update(['local/old']);
  assert.equal(unread, 0, 'existing files are not new notifications');
  update(['local/old', 'local/new']);
  assert.equal(unread, 1);
  update(['local/old', 'local/new', 'room/legacy'], false, true);
  assert.equal(unread, 1, 'the first successful legacy list establishes its own baseline');
  update(['local/old', 'room/legacy'], false, true);
  assert.equal(unread, 0, 'a deleted file stops contributing to the badge');
  update(['local/old', 'room/legacy', 'local/mobile'], false, true);
  assert.equal(unread, 1);
  update(['local/old', 'room/legacy', 'local/mobile'], true, true);
  assert.equal(unread, 0);
  update(['local/old', 'room/legacy', 'local/mobile', 'local/while-open'], true, true);
  assert.equal(unread, 0, 'files arriving while the panel is open are read');
  update(['local/old', 'room/legacy', 'local/mobile', 'local/while-open', 'local/later'], false, true);
  assert.equal(unread, 1);
  act(() => { layout.matches = true; layout.dispatchEvent(new Event('change')); });
  assert.equal(unread, 0, 'the desktop sidebar is already visible');
  assert.equal(view.toJSON(), null);
});
