import { NextResponse } from 'next/server';
import { readFile, stat } from 'node:fs/promises';
import { verifyActiveMeetingDocumentToken } from '@/lib/meeting-document-access';
import SharedFile from '@/models/SharedFile';
import dbConnect from '@/lib/db';
import { diskPath, localDownload } from '@/lib/server-file-storage';
import { supabaseServer } from '@/lib/supabaseServer';
import {
  MEETING_FILES_BUCKET,
  getMeetingStorageRoot,
} from '@/lib/meeting-storage';
import { sharedFileExtension } from '@/lib/shared-file-types';
import { convertPresentationToPdf, convertWordDocumentToPdf } from '@/lib/powerpoint-presentation';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth-options';
import Meeting from '@/models/Meeting';

export const runtime = 'nodejs';
export const maxDuration = 90;
const MAX_PREVIEW_BYTES = 100 * 1024 ** 2;
const previewTooLarge = new Error('PDF previews support files up to 100 MB. You can still download this file.');

// Uses the same shared-file access model as the existing download route.
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const key = url.searchParams.get('path') || '';
    const meetingId = url.searchParams.get('meetingId') || '';

    if (!key || !meetingId) {
      return NextResponse.json(
        { error: 'A meeting and shared presentation are required.' },
        { status: 400 },
      );
    }

    if (
      key.length > 1024 ||
      key.includes('\\') ||
      key.split('/').some((part) => part === '.' || part === '..')
    ) {
      return NextResponse.json({ error: 'Invalid shared-file reference.' }, { status: 400 });
    }

    const authorization = request.headers.get('authorization') || '';
    const accessToken = authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';

    try {
      await verifyActiveMeetingDocumentToken(accessToken, meetingId);
    } catch {
      return NextResponse.json(
        { error: 'Your meeting document access is invalid or expired.' },
        { status: 403 },
      );
    }
    await dbConnect();
    const meeting = await Meeting.findOne({ meetingId }).select('hostEmail sharedPresentation').lean();
    const session = await getServerSession(authOptions);
    const isHost = Boolean(session?.user?.email && String(session.user.email).toLowerCase() === String(meeting?.hostEmail || '').toLowerCase());
    let name: string;
    let readBytes: () => Promise<Uint8Array | null>;
    if (key.startsWith('local/')) {
      const location = diskPath(key);
      const file = await SharedFile.findOne({
        path: key,
        meetingId,
        ready: true,
      }).lean();
      if (!file) return NextResponse.json({ error: 'Shared presentation not found.' }, { status: 404 });
      name = file.name;
      readBytes = async () => {
        if (file.size > MAX_PREVIEW_BYTES) throw previewTooLarge;
        const info = await stat(location).catch(() => null);
        return info?.size === file.size ? readFile(location) : null;
      };
    } else {
      const root = getMeetingStorageRoot('meeting', meetingId);
      if (!key.startsWith(`${root}/`) || key.length <= root.length + 1) {
        return NextResponse.json(
          { error: 'The shared presentation does not belong to this meeting.' },
          { status: 404 },
        );
      }

      name = key.split('/').pop() || '';
      readBytes = async () => {
        const { data, error } = await supabaseServer.storage.from(MEETING_FILES_BUCKET).download(key);
        if (error || !data) return null;
        if (data.size > MAX_PREVIEW_BYTES) throw previewTooLarge;
        return new Uint8Array(await data.arrayBuffer());
      };
    }
    const extension = sharedFileExtension(name);
    const wordDocument = extension === 'doc' || extension === 'docx';
    if (!wordDocument && extension !== 'pdf' && !isHost && meeting?.sharedPresentation?.path !== key) {
      return NextResponse.json({ error: 'Only the host can prepare PowerPoint presentations.' }, { status: 403 });
    }
    const slides = ['ppt', 'pptx', 'pps', 'ppsx', 'odp'].includes(extension);
    if (!slides && !wordDocument && extension !== 'pdf') {
      return NextResponse.json({ error: 'This file type does not support PDF previews.' }, { status: 415 });
    }
    if (extension === 'pdf' && key.startsWith('local/')) {
      url.searchParams.set('preview', '1');
      return await localDownload(key, new Request(url, { headers: request.headers }));
    }
    const bytes = await readBytes();
    if (!bytes) return NextResponse.json({ error: 'The shared file is unavailable or incomplete.' }, { status: 404 });
    const pdf = slides ? await convertPresentationToPdf(bytes, extension)
      : wordDocument ? await convertWordDocumentToPdf(bytes, extension) : bytes;
    return new Response(new Uint8Array(pdf), { headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': slides ? 'inline; filename="slides.pdf"' : 'inline; filename="document.pdf"',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error: any) {
    if (error === previewTooLarge) {
      return NextResponse.json({ error: previewTooLarge.message }, { status: 413 });
    }
    return NextResponse.json({ error: error.message || 'Unable to prepare this presentation.' }, { status: 503 });
  }
}
