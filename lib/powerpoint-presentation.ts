import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const run = promisify(execFile);
let activeConversions = 0;

export async function convertPresentationToPdf(bytes: Uint8Array, extension: string) {
  if (!['ppt', 'pptx', 'pps', 'ppsx', 'odp'].includes(extension)) throw new Error('Unsupported presentation format.');
  return convertToPdf(bytes, extension, 'impress_pdf_Export', 'PowerPoint presentation');
}

export async function convertWordDocumentToPdf(bytes: Uint8Array, extension = 'doc') {
  if (!['doc', 'docx'].includes(extension)) throw new Error('Unsupported Word document format.');
  return convertToPdf(bytes, extension, 'writer_pdf_Export', 'Word document preview');
}

// Concurrent viewers of identical bytes share a LibreOffice job. Keep a bounded
// cache of immutable output for late joiners without retaining source files.
const conversions = new Map<string, Promise<Buffer>>();
const previews = new Map<string, Buffer>();
const previewBudget = 64 * 1024 ** 2;
let previewBytes = 0;
async function convertToPdf(bytes: Uint8Array, extension: string, filter: string, label: string) {
  const key = extension + ':' + createHash('sha256').update(bytes).digest('hex');
  const cached = previews.get(key);
  if (cached) return cached;
  const pending = conversions.get(key);
  if (pending) return pending;
  const conversion = runConversion(bytes, extension, filter, label).then(pdf => {
    if (pdf.length <= previewBudget) {
      for (const [oldKey, old] of previews) {
        if (previewBytes + pdf.length <= previewBudget) break;
        previews.delete(oldKey);
        previewBytes -= old.length;
      }
      previews.set(key, pdf);
      previewBytes += pdf.length;
    }
    return pdf;
  }).finally(() => conversions.delete(key));
  conversions.set(key, conversion);
  return conversion;
}

async function runConversion(bytes: Uint8Array, extension: string, filter: string, label: string) {
  if (activeConversions >= 2) throw new Error('Other files are being prepared. Please retry shortly.');
  activeConversions++;
  let binary: string | undefined;
  let folder: string | undefined;
  try {
    const windowsBinary = 'C:/Program Files/LibreOffice/program/soffice.exe';
    binary = process.env.LIBREOFFICE_PATH || (process.platform === 'win32'
      ? await access(windowsBinary).then(() => windowsBinary).catch(() => 'soffice.exe')
      : 'libreoffice');
    folder = await mkdtemp(path.join(os.tmpdir(), 'melanam-slides-'));
    const input = path.join(folder, `preview.${extension}`);
    await writeFile(input, bytes);
    await run(binary, [
      `-env:UserInstallation=${pathToFileURL(path.join(folder, 'profile')).href}`,
      '--headless', '--norestore', '--convert-to', `pdf:${filter}`,
      '--outdir', folder, input,
    ], { timeout: 60_000, maxBuffer: 1024 * 1024, windowsHide: true });
    const pdf = await readFile(path.join(folder, 'preview.pdf'));
    if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid conversion output');
    return pdf;
  } catch (error: any) {
    if (binary && error.code === 'ENOENT' && error.path === binary) {
      throw new Error(`${label} requires LibreOffice on the app server. Configure LIBREOFFICE_PATH.`);
    }
    throw new Error('Unable to generate a PDF preview. Check that the file is valid and opens without a password.');
  } finally {
    activeConversions--;
    if (folder) {
      // Only remove our own verified temporary directory, never an upload path.
      const target = path.resolve(folder);
      const temporaryRoot = path.resolve(os.tmpdir());
      if (path.dirname(target) === temporaryRoot && path.basename(target).startsWith('melanam-slides-')) {
        await rm(target, { recursive: true, force: true });
      }
    }
  }
}
