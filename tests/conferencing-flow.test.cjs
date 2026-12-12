const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const load = require('./load-typescript.cjs');

test('registration always creates the same account type, ignoring supplied roles', async () => {
  const saved = [];
  class User {
    static async findOne() { return null; }
    constructor(data) { Object.assign(this, data); this._id = 'user-id'; }
    async save() { saved.push(this); }
  }
  const { POST } = load('app/api/auth/register/route.ts', {
    '../../../../lib/db': async () => {}, '../../../../models/User': User,
    '../../../../models/Organization': { findOne: async () => null },
    '../../../../lib/workspace-usage': { canAddOrganizationSeat: async () => ({ ok: true }) },
  });
  for (const role of [undefined, 'student', 'instructor', 'enterprise_admin', 'admin']) {
    const response = await POST(new Request('http://localhost/api/auth/register', {
      method: 'POST', body: JSON.stringify({ email: ' Person@Example.com ', role }),
    }));
    assert.equal(response.status, 200);
    assert.equal(saved.at(-1).role, 'user');
    assert.equal(saved.at(-1).email, 'person@example.com');
  }
  const invalid = await POST(new Request('http://localhost/api/auth/register', {
    method: 'POST', body: JSON.stringify({ email: '   ' }),
  }));
  assert.equal(invalid.status, 400);
  assert.equal(saved.length, 5);
});

test('former account roles normalize on login without promoting the first user or special emails', async () => {
  let user;
  let saves = 0;
  const { authOptions } = load('lib/auth-options.ts', {
    'next-auth/providers/email': options => options,
    '@auth/mongodb-adapter': { MongoDBAdapter: () => ({}) },
    nodemailer: {}, './mongodb-adapter': Promise.resolve({}), './db': async () => {},
    '../models/User': { findOne: async () => user },
    '../models/Organization': { findOne: async () => null },
    './workspace-usage': { canAddOrganizationSeat: async () => ({ ok: true }) },
  });
  for (const role of ['student', 'instructor', 'enterprise_admin', 'user']) {
    user = { _id: 'id', email: 'admin@example.com', role, status: 'active', save: async () => { saves++; } };
    const token = await authOptions.callbacks.jwt({ token: { email: user.email } });
    assert.equal(token.role, 'user');
    const session = await authOptions.callbacks.session({ session: { user: {} }, token });
    assert.equal(session.user.role, 'user');
  }
  assert.equal(saves, 3);
});

test('Google sign-in creates a verified basic account and reuses existing email accounts', async t => {
  const previousId = process.env.GOOGLE_CLIENT_ID;
  const previousSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  t.after(() => {
    if (previousId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previousId;
    if (previousSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = previousSecret;
  });
  let existing = null;
  let writes = 0;
  const { authOptions } = load('lib/auth-options.ts', {
    'next-auth/providers/email': options => ({ id: 'email', ...options }),
    'next-auth/providers/google': options => ({ id: 'google', ...options }),
    '@auth/mongodb-adapter': { MongoDBAdapter: () => ({}) },
    nodemailer: {}, './mongodb-adapter': Promise.resolve({}), './db': async () => {},
    '../models/User': {
      findOne: async () => existing,
      findOneAndUpdate: async (query, update) => {
        writes++;
        if (!existing) existing = { email: query.email, ...update.$setOnInsert, status: 'active' };
        return existing;
      },
    },
    '../models/Organization': { findOne: async () => null },
    './workspace-usage': { canAddOrganizationSeat: async () => ({ ok: true }) },
  });
  assert.equal(authOptions.providers[0].id, 'google');
  assert.equal(authOptions.providers[0].allowDangerousEmailAccountLinking, true);
  assert.equal(authOptions.providers[0].profile({ sub: 'google-id', email: 'Person@Example.com' }).email, 'person@example.com');
  const attempt = verified => authOptions.callbacks.signIn({
    user: { email: 'Person@Example.com', name: 'Person' }, account: { provider: 'google' },
    profile: { email_verified: verified },
  });
  assert.equal(await attempt(false), false);
  assert.equal(writes, 0);
  assert.equal(await attempt(true), true);
  assert.equal(existing.email, 'person@example.com');
  assert.equal(existing.role, 'user');
  assert.equal(await attempt(true), true);
  assert.equal(writes, 2, 'the upsert reuses the same email account');
  existing.status = 'disabled';
  assert.equal(await attempt(true), false);
});

for (const subscription of [null, { plan: 'pro', active: true }, { plan: 'business', active: false }]) {
  test(`meeting workspace provisions only a missing plan (${subscription?.plan || 'new account'})`, async t => {
    const requests = [];
    t.mock.method(global, 'fetch', async (url, options) => {
      requests.push({ url, options });
      return Response.json({ subscription });
    });
    const { MeetingWorkspace } = load('components/meetings/MeetingWorkspace.tsx', {
      'next/link': ({ children, ...props }) => React.createElement('a', props, children),
      'next/navigation': { usePathname: () => '/meetings' },
    });
    let tree;
    await act(async () => { tree = create(React.createElement(MeetingWorkspace, null, 'Meeting content')); });
    t.after(() => act(() => tree.unmount()));
    assert.equal(requests.filter(r => r.options?.method === 'POST').length, subscription ? 0 : 1);
    if (!subscription) assert.deepEqual(JSON.parse(requests[1].options.body), { plan: 'free', initializeOnly: true });
    assert.equal(tree.root.findByType('main').children[0], 'Meeting content');
    const links = tree.root.findAllByType('a').map(link => link.props.href);
    assert.ok(links.includes('/meetings'));
    assert.ok(links.includes('/meetings/recordings'));
    assert.ok(!links.includes('/meetings/notes'));
  });
}

test('automatic Free activation inserts once and preserves existing memberships', async () => {
  let subscription;
  const { activateFreeMembership } = load('lib/membership.ts', {
    '@/lib/db': async () => {},
    '@/models/Meeting': {},
    '@/models/Subscription': {
      findOneAndUpdate: async (_filter, update) => subscription ||= update.$setOnInsert,
    },
  });
  const user = { _id: 'account-id', email: 'New@Example.com' };
  const free = await activateFreeMembership(user, 'First meeting', true);
  assert.equal(free.plan, 'free');
  assert.equal(free.status, 'active');
  assert.equal(free.amount, 0);
  assert.equal(free.currentPeriodEnd, null);
  assert.equal(await activateFreeMembership(user, 'Retry', true), free);
  subscription = { plan: 'pro', status: 'canceled' };
  assert.equal(await activateFreeMembership(user, 'First meeting', true), subscription);
});

test('any signed-in person can start a meeting and failed starts remain retryable', async t => {
  const navigations = [];
  let fail = true;
  t.mock.method(global, 'fetch', async (_url, options) => {
    assert.deepEqual(JSON.parse(options.body), { title: 'Instant meeting', description: '' });
    return fail ? Response.json({ error: 'Connection unavailable' }, { status: 503 }) : Response.json({ meetingId: 'new-room' });
  });
  const { MeetingActions } = load('components/meetings/MeetingActions.tsx', {
    'next/navigation': { useRouter: () => ({ push: path => navigations.push(path) }) },
    '@/components/CreateMeetingModal': { CreateMeetingModal: () => null },
    '@/components/JoinModal': { JoinModal: () => null },
    '@/components/ui/gradient-border-button': { GradientBorderButton: props => React.createElement('button', props) },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(MeetingActions)); });
  t.after(() => act(() => tree.unmount()));
  const button = () => tree.root.findAllByType('button').find(item => item.children.includes('Start meeting'));
  await act(async () => button().props.onClick());
  assert.equal(tree.root.findByProps({ role: 'alert' }).children[0], 'Connection unavailable');
  assert.equal(button().props.disabled, false);
  fail = false;
  await act(async () => button().props.onClick());
  assert.deepEqual(navigations, ['/room/new-room']);
});

test('meeting summary deletion checks ownership even for legacy privileged roles', async () => {
  let email = 'other@example.com';
  let saves = 0;
  const { DELETE } = load('app/api/ai/meeting-summary/[meetingId]/route.ts', {
    'next-auth': { getServerSession: async () => ({ user: { email, role: 'instructor' } }) },
    '@/lib/auth-options': { authOptions: {} }, '@/lib/db': async () => {},
    '@/models/Meeting': { findOne: async () => ({ hostEmail: 'host@example.com', save: async () => { saves++; } }) },
  });
  assert.equal((await DELETE(null, { params: { meetingId: 'room' } })).status, 403);
  assert.equal(saves, 0);
  email = 'HOST@example.com';
  assert.equal((await DELETE(null, { params: { meetingId: 'room' } })).status, 200);
  assert.equal(saves, 1);
});
