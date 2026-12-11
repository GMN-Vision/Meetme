// Run against a local Next server. API fixtures and the conference transport
// are isolated so the exercise does not create meetings or recordings in production.
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');

async function main() {
  const origin = process.env.MEETING_TEST_ORIGIN || 'http://127.0.0.1:3000';
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const host = await context.newPage();
    const guest = await context.newPage();
    const errors = [];
    const savedLines = new Set();
    let content, file, presentation, acknowledgeStop;
    const pdfSource = await context.newPage();
    await pdfSource.setContent('<h1>Meeting packet</h1><h1 style="break-before: page">Second page</h1>');
    const pdf = await pdfSource.pdf();
    await pdfSource.close();
    for (const page of [host, guest]) {
      const isHost = page === host;
      page.on('pageerror', error => errors.push(String(error)));
      await page.addInitScript(() => {
        window.JitsiMeetExternalAPI = class extends EventTarget {
          constructor() {
            super();
            this.channel = new BroadcastChannel('fixture-meeting');
            this.channel.onmessage = ({ data }) => this.dispatchEvent(Object.assign(new Event('endpointTextMessageReceived'), { eventData: { text: data } }));
            setTimeout(() => { this.dispatchEvent(new Event('videoConferenceJoined')); window.fixtureJoined = true; }, 200);
          }
          executeCommand(name, to, text) { if (name === 'sendEndpointTextMessage') this.channel.postMessage(text); }
          removeListener(name, listener) { this.removeEventListener(name, listener); }
          dispose() { this.channel.close(); }
        };
      });
      await page.routeWebSocket(/\/ws\//, socket => {
        if (isHost) host.captionSocket = socket;
        socket.onMessage(() => {});
      });
      await page.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (!url.pathname.startsWith('/api/')) {
          if (url.origin === origin) return route.continue();
          return route.fulfill({ status: 204 });
        }
        const json = value => route.fulfill({ json: value });
        switch (url.pathname) {
          case '/api/auth/session': return json({ user: { name: isHost ? 'Host' : 'Guest', email: isHost ? 'host@example.test' : 'guest@example.test' }, expires: '2099-01-01' });
          case '/api/get-meeting': return json({ meeting: { meetingId: 'browser-room', hostEmail: 'host@example.test', title: 'Browser verification' } });
          case '/api/meeting-access': return json({ success: true, approvalToken: 'test', documentAccessToken: 'document' });
          case '/api/meeting-token': return json({ token: 'fixture' });
          case '/api/files/limits': return json({ plan: 'Free', availableFileBytes: 10000000, maxFileBytes: 10000000 });
          case '/api/files/list': return json({ files: file ? [file] : [] });
          case '/api/files/upload':
            if (req.method() === 'POST') return json({ path: 'local/browser-room/pdf', chunkBytes: 4 * 1024 * 1024 });
            content = req.postDataBuffer();
            file = { path: 'local/browser-room/pdf', name: 'packet.pdf' };
            return json({ ...file, ready: true, offset: content.length });
          case '/api/files/presentation':
          case '/api/files/download': return route.fulfill({ body: content, contentType: 'application/pdf' });
          case '/api/meeting-presentation': {
            if (req.method() === 'POST') {
              const body = req.postDataJSON();
              if (body.path === null) {
                await new Promise(resolve => { acknowledgeStop = resolve; });
                presentation = null;
              } else presentation = { ...file, updatedAt: new Date().toISOString(), page: 1 };
            }
            if (req.method() === 'PATCH') presentation.page = req.postDataJSON().page;
            return json({ presentation: presentation ? { ...presentation, isPresenter: isHost } : null });
          }
          case '/api/recording/status': return json({ canRecord: isHost, canStop: false, recording: null });
          case '/api/captions/history': return json({ captions: [], roomCaptions: [] });
          case '/api/ai/save-results':
            for (const line of req.postDataJSON().transcript) savedLines.add(line.text);
            return json({ success: true });
          case '/api/video-playlist': return json({ playlist: { items: [], currentIndex: 0 } });
          case '/api/meeting-approvals': return json({ requests: [] });
          default: return json({});
        }
      });
      await page.goto(origin + '/room/browser-room', { waitUntil: 'domcontentloaded' });
    }
    await Promise.all([host, guest].map(page => page.waitForFunction(() => window.fixtureJoined)));
    const files = host.getByRole('complementary', { name: 'Share File sidebar' });
    await files.locator('input[type=file]').setInputFiles({ name: 'packet.pdf', mimeType: 'application/pdf', buffer: pdf });
    await files.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(guest.getByRole('button', { name: 'packet.pdf', exact: true })).toBeVisible();
    assert.deepEqual(content, pdf);
    await files.getByRole('button', { name: 'Present packet.pdf in meeting' }).click();
    const checkPage = async (page, number) => {
      const canvas = page.locator('[aria-label="Presented page ' + number + '"] canvas');
      await expect.poll(() => canvas.evaluate(el => {
        const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
        let dark = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] && pixels[i] < 100) dark++;
        return dark;
      })).toBeGreaterThan(0);
    };
    await Promise.all([host, guest].map(page => checkPage(page, 1)));
    await host.getByRole('button', { name: 'Next', exact: true }).click();
    await Promise.all([host, guest].map(page => checkPage(page, 2)));
    assert.ok(host.captionSocket);
    for (let i = 1; i <= 120; i++) {
      host.captionSocket.send(JSON.stringify({ type: 'caption', speakerId: 'speaker', text: 'Line ' + i, timestamp: i, final: true }));
    }
    await host.getByRole('button', { name: 'Stop presenting' }).click();
    await expect(host.getByRole('region', { name: 'Shared presentation' })).toHaveCount(0);
    await expect.poll(() => !!acknowledgeStop).toBe(true);
    acknowledgeStop();
    await expect(guest.getByRole('region', { name: 'Shared presentation' })).toHaveCount(0, { timeout: 2000 });
    await expect.poll(() => savedLines.size, { timeout: 10000 }).toBe(120);
    assert.deepEqual(errors, []);
    console.log('Two Chromium participants shared and rendered both PDF pages, stopped the presentation, and checkpointed all 120 final captions.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
