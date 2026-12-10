import { authorizeCaptionPublisher, captionReply } from '@/lib/meeting-captions';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const { meetingId } = await request.json().catch(() => ({}));
    if (typeof meetingId !== 'string' || !meetingId) return captionReply({ error: 'Meeting ID required.' }, 400);
    const access = await authorizeCaptionPublisher(request, meetingId, true);
    if (access.response) return access.response;

    const key = process.env.ASSEMBLYAI_API_KEY || process.env.AAI_API_KEY;
    if (!key) return captionReply({ error: 'Server transcription is unavailable. Try a browser with speech recognition.' }, 503);
    const params = new URLSearchParams({ expires_in_seconds: '10' });
    if (access.remainingMs !== null) {
      const seconds = Math.floor(access.remainingMs / 1000) - 10;
      if (seconds < 60) return captionReply({ error: 'Less than one minute remains for a new streaming connection.' }, 409);
      params.set('max_session_duration_seconds', String(seconds));
    }
    const response = await fetch(`https://streaming.assemblyai.com/v3/token?${params}`, {
      headers: { Authorization: key }, cache: 'no-store', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Token request failed');
    const { token } = await response.json();
    if (typeof token !== 'string' || !token) throw new Error('Missing token');
    return captionReply({ token, model: process.env.ASSEMBLYAI_SPEECH_MODEL || 'universal-3-6-pro' });
  } catch {
    return captionReply({ error: 'Could not connect to live transcription. Try again.' }, 502);
  }
}
