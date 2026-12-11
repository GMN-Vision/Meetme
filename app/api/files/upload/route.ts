import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth-options';
import { getWorkspaceQuota, assertStorageCapacity } from '@/lib/workspace-usage';
import { CHUNK_BYTES, uploadChunkBytes, FILE_LIMITS, diskPath, withStorageLock, cleanupExpiredUploads } from '@/lib/server-file-storage';
import SharedFile from '@/models/SharedFile';
import { mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import dbConnect from '@/lib/db';
import Meeting from '@/models/Meeting';
import { consumeMeetingApproval } from '@/lib/meeting-approval-access';

export const runtime = 'nodejs';

async function identity() {
  const session = await getServerSession(authOptions);
  return { email: String(session?.user?.email || '').toLowerCase(), admin: (session?.user as any)?.role === 'admin' };
}

// Reserve the full file size before accepting bytes. Each PUT is at most 4 MiB.
export async function POST(req: Request) {
  try {
    const user = await identity();
    if (!user.email) return NextResponse.json({ error: 'Sign in to upload files' }, { status: 401 });
    const body = await req.json().catch(() => null);
    if (!body || typeof body.meetingId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(body.meetingId)) {
      return NextResponse.json({ error: 'A valid meeting ID is required' }, { status: 400 });
    }
    const { meetingId, name, size, approvalId, requestId } = body;
    if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/i.test(requestId))) {
      return NextResponse.json({ error: 'Invalid upload request ID' }, { status: 400 });
    }
    if (typeof name !== 'string' || !name.trim() || name.length > 255 || !Number.isSafeInteger(size) || size < 1) {
      return NextResponse.json({ error: 'A file name and positive file size are required' }, { status: 400 });
    }
    // Bind reservation retries to the uploader even when a proxy loses the POST response.
    const digest = requestId && createHash('sha256').update(JSON.stringify([meetingId, user.email, requestId])).digest('hex');
    const id = digest ? [digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16), digest.slice(16, 20), digest.slice(20, 32)].join('-') : randomUUID();
    const key = `local/${meetingId}/${id}`;
    await dbConnect();
    const meeting = await Meeting.findOne({ meetingId }, 'hostEmail activeSessionStartedAt endedAt');
    if (!meeting) return NextResponse.json({ error: 'Meeting is unavailable' }, { status: 404 });
    const quota = await getWorkspaceQuota(user.email, user.admin);
    if (!quota?.planDefinition.features.files) return NextResponse.json({ error: 'File sharing is not included in your plan' }, { status: 402 });
    if (size > FILE_LIMITS[quota.plan]) return NextResponse.json({ error: 'This file exceeds your plan\'s per-file limit' }, { status: 413 });
    await cleanupExpiredUploads();
    return await withStorageLock(`workspace:${quota.scope}:${quota.scopeId}`, async () => {
      if (requestId) {
        const reserved = await SharedFile.findOne({ path: key, ownerEmail: user.email });
        if (reserved) {
          if (reserved.name !== name || reserved.size !== size) return NextResponse.json({ error: 'This request already reserved a different file.' }, { status: 409 });
          return NextResponse.json({ path: key, chunkBytes: uploadChunkBytes() });
        }
      }
      const capacity = await assertStorageCapacity(user.email, size, user.admin, quota);
      if (!capacity.ok) return NextResponse.json({ error: capacity.error }, { status: 402 });
      if (meeting.activeSessionStartedAt && !meeting.endedAt && String(meeting.hostEmail).toLowerCase() !== user.email) {
        const approved = await consumeMeetingApproval({ meetingId, approvalId: String(approvalId || ''), type: 'file', requesterEmail: user.email, payload: { name, size } });
        if (!approved) return NextResponse.json({ error: 'Host approval is required to share this file' }, { status: 403 });
      }
      await mkdir(path.dirname(diskPath(key)), { recursive: true });
      const handle = await open(diskPath(key), 'wx');
      await handle.close();
      try {
        await SharedFile.create({ path: key, meetingId, name, size, ownerEmail: user.email,
          workspace: `${quota.scope}:${quota.scopeId}`, expiresAt: new Date(Date.now() + 24 * 3600 * 1000) });
      } catch (error) { await unlink(diskPath(key)); throw error; }
      return NextResponse.json({ path: key, chunkBytes: uploadChunkBytes() });
    });
  } catch (error: any) {
    console.error('[files/upload] reservation failed', error);
    return NextResponse.json({ error: 'Unable to reserve file storage. Please retry shortly.' }, { status: 503 });
  }
}

// Owner-only acknowledgement lookup for interrupted uploads.
export async function GET(req: Request) {
  try {
    const user = await identity();
    if (!user.email) return NextResponse.json({ error: 'Sign in to upload files' }, { status: 401 });
    const path = new URL(req.url).searchParams.get('path') || '';
    await dbConnect();
    const file = await SharedFile.findOne({ path, ownerEmail: user.email }, 'offset ready expiresAt').lean();
    if (!file || (!file.ready && file.expiresAt <= new Date())) return NextResponse.json({ error: 'Upload not found or expired' }, { status: 404 });
    return NextResponse.json({ path, offset: file.offset, ready: file.ready }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[files/upload] status lookup failed', error);
    return NextResponse.json({ error: 'Upload storage is unavailable.' }, { status: 503 });
  }
}

export async function PUT(req: Request) {
  try {
    const user = await identity();
    if (!user.email) return NextResponse.json({ error: 'Sign in to upload files' }, { status: 401 });
    const url = new URL(req.url);
    const key = url.searchParams.get('path') || '';
    try { diskPath(key); } catch { return NextResponse.json({ error: 'Invalid upload path' }, { status: 400 }); }
    const offset = Number(url.searchParams.get('offset'));
    if (!url.searchParams.has('offset') || !Number.isSafeInteger(offset) || offset < 0) return NextResponse.json({ error: 'Invalid offset' }, { status: 400 });
    await dbConnect();
    return await withStorageLock(key, async () => {
      const file = await SharedFile.findOne({ path: key, ownerEmail: user.email });
      if (!file || (!file.ready && file.expiresAt <= new Date())) return NextResponse.json({ error: 'Upload not found or expired' }, { status: 404 });
      if (file.ready || offset !== file.offset) return NextResponse.json({ error: 'Upload offset mismatch', offset: file.offset, ready: file.ready }, { status: 409 });
      if (!req.body) return NextResponse.json({ error: 'Missing file data' }, { status: 400 });
      const declaredBytes = Number(req.headers.get('content-length'));
      if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0 || declaredBytes > CHUNK_BYTES) {
        return NextResponse.json({ error: 'Invalid upload chunk length' }, { status: 413 });
      }
      const reader = req.body.getReader();
      const handle = await open(diskPath(key), 'r+');
      let received = 0;
      const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, file.size - offset, declaredBytes || CHUNK_BYTES));
      // Bound memory to one server chunk and write it contiguously. HTTP frames
      // can be much smaller than filesystem writes, especially behind a proxy.
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (received + value.byteLength > buffer.length || offset + received + value.byteLength > file.size) {
            await reader.cancel();
            return NextResponse.json({ error: 'Upload chunk exceeds allowed size' }, { status: 413 });
          }
          buffer.set(value, received);
          received += value.byteLength;
        }
        if (!received) return NextResponse.json({ error: 'Empty upload chunk' }, { status: 400 });
        let written = 0;
        while (written < received) {
          const result = await handle.write(buffer, written, received - written, offset + written);
          if (!result.bytesWritten) throw new Error('Unable to write upload');
          written += result.bytesWritten;
        }
        if (offset + received === file.size && (await handle.stat()).size !== file.size) throw new Error('File size verification failed');
        await handle.sync();
        file.offset += received;
        file.ready = file.offset === file.size;
        await file.save();
        return NextResponse.json({ path: key, offset: file.offset, ready: file.ready });
      } finally { await handle.close(); reader.releaseLock(); }
    });
  } catch (error: any) {
    console.error('[files/upload] write failed', error);
    return NextResponse.json({ error: 'The file could not be saved to storage. Please retry.' }, { status: 503 });
  }
}
