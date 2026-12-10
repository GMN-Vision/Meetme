import { authorizeCaptionPublisher, captionReply, storeCaption } from '@/lib/meeting-captions';

export async function PUT(request: Request) {
  try {
    const { meetingId } = await request.json().catch(() => ({}));
    if (typeof meetingId !== 'string' || !meetingId) return captionReply({ error: 'Meeting ID required.' }, 400);
    const access = await authorizeCaptionPublisher(request, meetingId, true);
    if (access.response) return access.response;
    return captionReply({ remainingMs: access.remainingMs });
  } catch {
    return captionReply({ error: 'Could not start subtitles. Try again.' }, 503);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { meetingId } = body;
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 4000) : '';
    if (typeof meetingId !== 'string' || !meetingId || !text) return captionReply({ error: 'Meeting ID and caption text are required.' }, 400);
    const access = await authorizeCaptionPublisher(request, meetingId);
    if (access.response) return access.response;
    const now = Date.now();
    await storeCaption(access.participant.meeting, {
      text, speaker: access.speaker, speakerId: access.speakerId,
      final: body.final === true,
      timestamp: Number.isSafeInteger(body.timestamp) && Math.abs(body.timestamp - now) < 5 * 60_000 ? body.timestamp : now,
    });
    return captionReply({ success: true });
  } catch {
    return captionReply({ error: 'Could not save this caption. Try again.' }, 503);
  }
}
