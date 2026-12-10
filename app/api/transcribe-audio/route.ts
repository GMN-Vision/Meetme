import { NextRequest, NextResponse } from 'next/server';
import { requireCredits } from '@/lib/membership';
import { authorizeCaptionPublisher, storeCaption } from '@/lib/meeting-captions';

const ASSEMBLYAI_API_KEY = process.env.ASSEMBLYAI_API_KEY || process.env.AAI_API_KEY || '';
const ASSEMBLYAI_TRANSCRIBE_LANGUAGE = process.env.ASSEMBLYAI_TRANSCRIBE_LANGUAGE || process.env.AAI_TRANSCRIBE_LANGUAGE || '';

type AssemblyAIUtterance = {
  text?: string;
  speaker?: string | number;
};

type AssemblyAITranscript = {
  status?: string;
  text?: string;
  utterances?: AssemblyAIUtterance[];
};

async function uploadToAssemblyAI(audioFile: File): Promise<string> {
  const headers: Record<string, string> = {
    authorization: ASSEMBLYAI_API_KEY,
  };
  const contentType = resolveAudioContentType(audioFile);

  if (contentType) {
    headers['content-type'] = contentType;
  }

  const uploadResponse = await fetch('https://api.assemblyai.com/v2/upload', {
    method: 'POST',
    headers,
    body: audioFile,
  });

  if (!uploadResponse.ok) {
    const text = await uploadResponse.text();
    throw new Error(`AssemblyAI upload failed: ${uploadResponse.status} ${text}`);
  }

  const json = await uploadResponse.json();
  return json.upload_url;
}

async function transcribeAudio(audioUrl: string): Promise<AssemblyAITranscript> {
  const createResponse = await fetch('https://api.assemblyai.com/v2/transcript', {
    method: 'POST',
    headers: {
      authorization: ASSEMBLYAI_API_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      audio_url: audioUrl,
      speech_models: ['universal-3-pro', 'universal-2'],
      ...(ASSEMBLYAI_TRANSCRIBE_LANGUAGE
        ? { language_detection: false, language_code: ASSEMBLYAI_TRANSCRIBE_LANGUAGE }
        : { language_detection: true }),
      speaker_labels: true,
      punctuate: true,
      format_text: true,
    }),
  });

  if (!createResponse.ok) {
    const text = await createResponse.text();
    throw new Error(`AssemblyAI create failed: ${createResponse.status} ${text}`);
  }

  const created = await createResponse.json();
  const transcriptId = created.id;

  const startedAt = Date.now();
  while (Date.now() - startedAt < 60000) {
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const pollResponse = await fetch(`https://api.assemblyai.com/v2/transcript/${transcriptId}`, {
      headers: { authorization: ASSEMBLYAI_API_KEY },
    });

    if (!pollResponse.ok) {
      const text = await pollResponse.text();
      throw new Error(`AssemblyAI poll failed: ${pollResponse.status} ${text}`);
    }

    const status = await pollResponse.json();
    if (status.status === 'completed') {
      return status as AssemblyAITranscript;
    }

    if (status.status === 'error') {
      throw new Error(`AssemblyAI transcription failed: ${status.error || 'unknown error'}`);
    }
  }

  throw new Error('AssemblyAI transcription timed out');
}

function extractCaptionSegments(
  transcript: AssemblyAITranscript,
  localSpeakerName?: string,
  localSpeakerId?: string
) {
  const utterances = Array.isArray(transcript.utterances) ? transcript.utterances : [];
  const speakerName = cleanSpeakerName(localSpeakerName);
  const speakerId = cleanSpeakerId(localSpeakerId);

  if (utterances.length > 0) {
    return utterances
      .map((utterance) => ({
        text: String(utterance?.text || '').trim(),
        speakerId: speakerId || String(utterance?.speaker || '1'),
        speaker: speakerName || `Speaker ${String(utterance?.speaker || '1')}`,
      }))
      .filter((segment) => segment.text.length > 0);
  }

  const text = String(transcript.text || '').trim();
  return text
    ? [{
        text,
        speakerId: speakerId || 'local-user',
        speaker: speakerName || 'You',
      }]
    : [];
}

export async function POST(request: NextRequest) {
  if (!ASSEMBLYAI_API_KEY) {
    return NextResponse.json({ error: 'Server transcription is unavailable. Try a browser with speech recognition.' }, { status: 503 });
  }

  try {
    const formData = await request.formData();
    const audioFile = formData.get('audio');
    const meetingId = formData.get('meetingId');
    const durationSeconds = Number(formData.get('durationSeconds') || 3);

    if (!audioFile || typeof audioFile === 'string' || typeof meetingId !== 'string' || !meetingId ||
        !Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > 60 || audioFile.size > 5 * 1024 ** 2) {
      return NextResponse.json({ error: 'Invalid meeting audio segment.' }, { status: 400 });
    }
    const capturedAt = Number(formData.get('capturedAt'));
    const capture = Number.isSafeInteger(capturedAt) && capturedAt > 0
      ? { start: capturedAt, end: capturedAt + (durationSeconds - 0.5) * 1000 }
      : undefined;
    const access = await authorizeCaptionPublisher(request, meetingId, 'publish', capture);
    if (access.response) return access.response;

    if (audioFile.size < 1000) {
      return NextResponse.json({ silence: true });
    }

    if (!access.isAdmin && !access.free) {
      const creditCheck = await requireCredits(access.email, Math.max(0.05, Math.round((durationSeconds / 60) * 100) / 100), 'live captions');
      if (!creditCheck.ok) {
        return NextResponse.json(
          { error: creditCheck.error, code: creditCheck.code, membership: creditCheck.membership || null },
          { status: creditCheck.status }
        );
      }
    }

    const audioUrl = await uploadToAssemblyAI(audioFile);
    const transcript = await transcribeAudio(audioUrl);
    const segments = extractCaptionSegments(
      transcript,
      access.speaker,
      access.speakerId,
    );

    if (segments.length === 0) {
      return NextResponse.json({ silence: true });
    }

    const now = Date.now();
    const timestamp = Number.isSafeInteger(capturedAt) && Math.abs(now - capturedAt) < 5 * 60_000 ? capturedAt : now;
    for (const [index, segment] of segments.entries()) {
      await storeCaption(access.participant.meeting, { ...segment, final: true, timestamp: timestamp + index });
    }

    return NextResponse.json({ text: String(transcript.text || '').trim(), segments });
  } catch (error) {
    console.error('[transcribe-audio] error:', error);
    return NextResponse.json(
      { error: 'Could not transcribe this audio. Turn subtitles on to retry.' },
      { status: 502 }
    );
  }
}

function resolveAudioContentType(audioFile: File) {
  const fileType = String(audioFile.type || '').trim();

  if (fileType) {
    return fileType;
  }

  const fileName = String(audioFile.name || '').toLowerCase();

  if (fileName.endsWith('.ogg')) {
    return 'audio/ogg';
  }

  if (fileName.endsWith('.mp4')) {
    return 'audio/mp4';
  }

  if (fileName.endsWith('.webm')) {
    return 'audio/webm';
  }

  return '';
}

function cleanSpeakerName(value?: string | null) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanSpeakerId(value?: string | null) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9@._:-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
