import { NextResponse } from 'next/server';
import { verifyMeetingApprovalToken } from '@/lib/meeting-approval-access';
import { captionBackendUrl } from '@/lib/caption-backend';
import { readRoomCaptions } from '@/lib/meeting-captions';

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
  const readLegacy = async () => {
    const url = new URL(`${captionBackendUrl}/api/rooms/${encodeURIComponent(meetingId)}/captions`);
    const after = query.get('after');
    if (after && /^\d+$/.test(after)) url.searchParams.set('after', after);
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(query.has('roomAfter') ? 650 : 5000) });
    if (!response.ok) throw new Error();
    const body = await response.json();
    if (!Array.isArray(body.captions)) throw new Error();
    return body.captions;
  };
  const roomAfter = query.get('roomAfter');
  const cursor = Number(roomAfter);
  const [legacy, room] = await Promise.allSettled([
    readLegacy(),
    roomAfter === null ? Promise.resolve([]) : readRoomCaptions(meetingId, Number.isSafeInteger(cursor) && cursor > 0 ? cursor : 0),
  ]);
  if (legacy.status === 'rejected' && (roomAfter === null || room.status === 'rejected')) return NextResponse.json({ error: 'The caption service is unavailable.' }, { status: 503 });
  return NextResponse.json({ captions: legacy.status === 'fulfilled' ? legacy.value : [], roomCaptions: room.status === 'fulfilled' ? room.value : [] }, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
