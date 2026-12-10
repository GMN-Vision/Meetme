import { createHash } from 'node:crypto';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth-options';
import { FREE_SUBTITLE_MINUTES } from '@/lib/billing-plans';
import { requireFeatureAccess } from '@/lib/membership';
import { verifyMeetingApprovalToken } from '@/lib/meeting-approval-access';
import { checkpointTranscript } from '@/lib/meeting-transcript';
import MeetingCaptions from '@/models/MeetingCaptions';
import MeetingSubtitleWindow from '@/models/MeetingSubtitleWindow';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const DAY_MS = 24 * 60 * 60 * 1000;

export function captionReply(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export async function authorizeCaptionPublisher(request: Request, meetingId: string, start = false) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.toLowerCase();
  if (!email) return { response: captionReply({ error: 'Sign in to start subtitles.' }, 401) };

  let participant: Awaited<ReturnType<typeof verifyMeetingApprovalToken>>;
  try {
    participant = await verifyMeetingApprovalToken((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), meetingId);
    if (participant.userEmail !== email) throw new Error('Account mismatch');
  } catch {
    return { response: captionReply({ error: 'Rejoin the meeting before starting subtitles.' }, 403) };
  }

  const isAdmin = Boolean((session?.user as { role?: string })?.role === 'admin');
  let free = false;
  let remainingMs: number | null = null;
  if (!isAdmin) {
    const access = await requireFeatureAccess(email, 'captions');
    if (!access.ok) return { response: captionReply({ error: access.error, code: access.code }, access.status) };
    free = access.subscription.plan === 'free';
    if (free) {
      const key = createHash('sha256').update(JSON.stringify([meetingId, email])).digest('hex');
      const now = Date.now();
      const roomCutoff = participant.meeting.activeSessionEndsAt;
      const window = start ? await MeetingSubtitleWindow.findOneAndUpdate({ _id: key }, {
        $setOnInsert: {
          endsAt: new Date(now + FREE_SUBTITLE_MINUTES * 60_000),
          ...(roomCutoff && { expiresAt: new Date(new Date(roomCutoff).getTime() + DAY_MS) }),
        },
      }, { upsert: true, new: true }).lean() : await MeetingSubtitleWindow.findById(key).lean();
      remainingMs = window ? Math.max(0, window.endsAt.getTime() - Date.now()) : 0;
      if (remainingMs === 0) return { response: captionReply({
        error: `Your Free plan's ${FREE_SUBTITLE_MINUTES} minutes of subtitles for this meeting have ended. Upgrade to continue.`,
        code: 'SUBTITLE_LIMIT_REACHED',
      }, 402) };
    }
  }

  const name = String(session?.user?.name || '').trim();
  return {
    participant, email, isAdmin, free, remainingMs,
    speaker: (name && !name.includes('@') ? name : email.split('@')[0]).slice(0, 120),
    speakerId: `speaker:${createHash('sha256').update(JSON.stringify([meetingId, email])).digest('hex').slice(0, 24)}`,
  };
}

export async function storeCaption(
  meeting: { meetingId: string; hostEmail: string; title: string },
  input: { text: string; timestamp: number; speaker: string; speakerId: string; final: boolean },
) {
  const { final, ...line } = input;
  if (final) await checkpointTranscript(meeting, [line]);

  // A single room counter orders concurrent writes across all app workers.
  const now = Date.now();
  const result = await MeetingCaptions.findOneAndUpdate({ _id: meeting.meetingId }, [
    { $set: { sequence: { $max: [now, { $add: [{ $ifNull: ['$sequence', 0] }, 1] }] }, expiresAt: new Date(now + DAY_MS) } },
    { $set: { items: { $slice: [{ $concatArrays: [
      { $ifNull: ['$items', []] },
      [{ $mergeObjects: [{ $literal: { type: 'caption', ...input } }, { receivedAt: '$sequence' }] }],
    ] }, -300] } } },
  ], { upsert: true, new: true, projection: { sequence: 1 } }).lean();
  return result?.sequence;
}

export async function readRoomCaptions(meetingId: string, after: number) {
  const room = await MeetingCaptions.findOne({ _id: meetingId, expiresAt: { $gt: new Date() } }).lean();
  if (!room) return [];
  const cutoff = after || Date.now() - 15_000;
  return room.items.filter(item => Number(item.receivedAt) > cutoff);
}
