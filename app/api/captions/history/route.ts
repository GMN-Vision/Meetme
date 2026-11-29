import { NextResponse } from 'next/server';
import { verifyMeetingApprovalToken } from '@/lib/meeting-approval-access';
import { captionBackendUrl } from '@/lib/caption-backend';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const meetingId = query.get('meetingId') || '';
  if (!meetingId || meetingId === '.' || meetingId === '..') return NextResponse.json({ error: 'Meeting ID required.' }, { status: 400 });
  try {
    await verifyMeetingApprovalToken((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), meetingId);
  } catch {
    return NextResponse.json({ error: 'Rejoin the meeting to receive subtitles.' }, { status: 403 });
  }
  try {
    const url = new URL(`${captionBackendUrl}/api/rooms/${encodeURIComponent(meetingId)}/captions`);
    const after = query.get('after');
    if (after && /^\d+$/.test(after)) url.searchParams.set('after', after);
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error();
    const body = await response.json();
    if (!Array.isArray(body.captions)) throw new Error();
    return NextResponse.json({ captions: body.captions }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'The caption service is unavailable.' }, { status: 503 });
  }
}
