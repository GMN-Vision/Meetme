const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = require('./load-typescript.cjs');

test('shared slide preview uses the stored file name and is available to other participants', async () => {
  let stored = { name: 'shared.PPT', size: 4 };
  let activePresentation = { path: 'local/room/id' };
  let conversions = 0;
  const { GET } = load('app/api/files/presentation/route.ts', {
    '@/lib/db': async () => {},
    '@/lib/meeting-document-access': { verifyActiveMeetingDocumentToken: async () => ({ participantKey: 'viewer' }) },
    'next-auth': { getServerSession: async () => ({ user: { email: 'viewer@example.com' } }) },
    '@/lib/auth-options': { authOptions: {} },
    '@/models/Meeting': { findOne: () => ({ select: () => ({ lean: async () => ({ hostEmail: 'host@example.com', sharedPresentation: activePresentation }) }) }) },
    '@/models/SharedFile': { findOne: () => ({ lean: async () => stored }) },
    '@/lib/server-file-storage': { diskPath: () => '/shared-file' },
    '@/lib/supabaseServer': { supabaseServer: {} },
    'node:fs/promises': { stat: async () => ({ size: stored.size }), readFile: async () => Buffer.from('deck') },
    '@/lib/powerpoint-presentation': {
      convertPresentationToPdf: async (bytes, extension) => {
        conversions++;
        assert.equal(extension, 'ppt');
        assert.equal(bytes.toString(), 'deck');
        return Buffer.from('%PDF-test');
      },
      convertWordDocumentToPdf: async bytes => {
        assert.equal(bytes.toString(), 'deck');
        return Buffer.from('%PDF-doc');
      },
    },
  });
  const request = () => new Request('https://app/api/files/presentation?path=local/room/id&meetingId=room&name=untrusted.exe', { headers: { Authorization: 'Bearer joined' } });
  const response = await GET(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(await response.text(), '%PDF-test');
  stored = { name: 'large.ppt', size: 101 * 1024 ** 2 };
  assert.equal((await GET(request())).status, 413);
  assert.equal(conversions, 1);
  stored = null;
  assert.equal((await GET(request())).status, 404);
  activePresentation = null;
  stored = { name: 'shared.PPT', size: 4 };
  assert.equal((await GET(request())).status, 403);
  stored = { name: 'shared.DOC', size: 4 };
  const document = await GET(request());
  assert.equal(document.status, 200);
  assert.equal(document.headers.get('content-type'), 'application/pdf');
  assert.equal(await document.text(), '%PDF-doc');
  stored = { name: 'shared.DOCX', size: 4 };
  const docx = await GET(request());
  assert.equal(docx.status, 200);
  assert.equal(await docx.text(), '%PDF-doc');
});

test('real PPT, PPTX and DOC files convert to PDF without changing the originals', async t => {
  const binary = process.env.LIBREOFFICE_PATH || (process.platform === 'win32'
    ? 'C:/Program Files/LibreOffice/program/soffice.exe' : '/usr/bin/libreoffice');
  try { await fs.access(binary); } catch { t.skip('LibreOffice is not installed on this test host'); return; }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'melanam-slide-test-'));
  t.after(async () => {
    const target = path.resolve(directory);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
    assert.ok(path.basename(target).startsWith('melanam-slide-test-'));
    await fs.rm(target, { recursive: true, force: true });
  });
  const source = path.join(directory, 'sample.fodp');
  await fs.writeFile(source, `<?xml version="1.0" encoding="UTF-8"?>
    <office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
      xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
      xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
      xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
      office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.presentation">
      <office:body><office:presentation><draw:page draw:name="Slide 1">
      <draw:frame svg:x="1cm" svg:y="1cm" svg:width="15cm" svg:height="5cm">
      <draw:text-box><text:p>Shared meeting presentation</text:p></draw:text-box>
      </draw:frame></draw:page></office:presentation></office:body>
    </office:document>`);
  const { convertPresentationToPdf, convertWordDocumentToPdf } = load('lib/powerpoint-presentation.ts');
  for (const extension of ['ppt', 'pptx']) {
    await promisify(execFile)(binary, [
      `-env:UserInstallation=${pathToFileURL(path.join(directory, 'fixture-profile')).href}`,
      '--headless', '--convert-to', extension, '--outdir', directory, source,
    ], { timeout: 60000, windowsHide: true });
    const filename = path.join(directory, `sample.${extension}`);
    const bytes = await fs.readFile(filename);
    const pdf = await convertPresentationToPdf(bytes, extension);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.length > 1000);
    assert.deepEqual(await fs.readFile(filename), bytes);
  }
  const wordSource = path.join(directory, 'notes.rtf');
  await fs.writeFile(wordSource, '{\\rtf1\\ansi Shared meeting notes}');
  await promisify(execFile)(binary, [
    `-env:UserInstallation=${pathToFileURL(path.join(directory, 'fixture-profile')).href}`,
    '--headless', '--convert-to', 'doc:MS Word 97', '--outdir', directory, wordSource,
  ], { timeout: 60000, windowsHide: true });
  const wordFile = path.join(directory, 'notes.doc');
  const wordBytes = await fs.readFile(wordFile);
  const wordPdf = await convertWordDocumentToPdf(wordBytes);
  assert.equal(wordPdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(wordPdf.length > 1000);
  assert.deepEqual(await fs.readFile(wordFile), wordBytes);
  await promisify(execFile)(binary, [
    `-env:UserInstallation=${pathToFileURL(path.join(directory, 'fixture-profile')).href}`,
    '--headless', '--convert-to', 'docx', '--outdir', directory, wordSource,
  ], { timeout: 60000, windowsHide: true });
  const docxFile = path.join(directory, 'notes.docx');
  const docxBytes = await fs.readFile(docxFile);
  const docxPdf = await convertWordDocumentToPdf(docxBytes, 'docx');
  assert.equal(docxPdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(docxPdf.length > 1000);
  assert.deepEqual(await fs.readFile(docxFile), docxBytes);
});
