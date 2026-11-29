'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { isPlanUpgradeError } from '@/components/UpgradeCallout';

interface AudioCaptureProps {
  meetingId: string;
  enabled?: boolean;
  className?: string;
  buttonClassName?: string;
  labelClassName?: string;
  speakerName?: string;
  speakerId?: string;
}

type SpeechRecognitionResult = {
  isFinal: boolean;
  [index: number]: {
    transcript: string;
  };
};

type SpeechRecognitionEvent = Event & {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResult;
  };
};

type SpeechRecognitionErrorEvent = Event & {
  error?: string;
  message?: string;
};

type BrowserSpeechRecognition = EventTarget & {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
};

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

const RECORDER_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
];
const APPLE_RECORDER_MIME_TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  ...RECORDER_MIME_TYPES,
];
const RECORDER_SEGMENT_MS = 3000;
const finishingSessions = new WeakSet<AbortSignal>();

declare global {
  interface Window {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  }
}

export function AudioCapture({
  meetingId,
  enabled = true,
  className,
  buttonClassName,
  labelClassName = 'hidden sm:inline',
  speakerName,
  speakerId,
}: AudioCaptureProps) {
  const sessionRef = useRef<AbortController | null>(null);
  const accessCheckedAt = useRef(0);
  const [state, setState] = useState<'off' | 'starting' | 'listening'>('off');
  const [error, setError] = useState('');

  const stopListening = () => {
    sessionRef.current?.abort();
    sessionRef.current = null;
    setState('off');
  };

  useEffect(() => {
    setState('off');
    setError('');
    accessCheckedAt.current = 0;
    const controller = new AbortController();
    // Safari can require recognition.start() to run directly in the click.
    // Preflight while the control is visible. Every publish still checks access.
    if (enabled) void fetch('/api/captions/publish', { cache: 'no-store', signal: controller.signal })
      .then(response => { if (!controller.signal.aborted && response.ok) accessCheckedAt.current = Date.now(); })
      .catch(() => {});
    return () => {
      controller.abort();
      sessionRef.current?.abort();
      sessionRef.current = null;
    };
  }, [enabled, meetingId, speakerId]);

  const startListening = async () => {
    if (!enabled || sessionRef.current) return;
    const session = new AbortController();
    sessionRef.current = session;
    setState('starting');
    setError('');
    const failed = (cause: unknown) => {
      if (sessionRef.current !== session || session.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : 'Could not start subtitles. Try again.');
      stopListening();
    };
    try {
      if (Date.now() - accessCheckedAt.current >= 60000) {
        const access = await fetch('/api/captions/publish', { cache: 'no-store', signal: session.signal });
        if (!access.ok) {
          const body = await access.json().catch(() => ({}));
          throw new Error(body.error || 'Could not check subtitle access. Try again.');
        }
        accessCheckedAt.current = Date.now();
      }
      if (session.signal.aborted) return;
      const speaker = normalizeSpeakerName(speakerName) || 'You';
      await captureSpeech(meetingId, speaker, normalizeSpeakerId(speakerId || speaker) || 'local-user', session.signal,
        () => { if (!session.signal.aborted) setState('listening'); }, failed);
    } catch (cause) { failed(cause); }
  };

  const isListening = state === 'listening';
  const isEmbedded = Boolean(className);
  const wrapperClassName = className || 'fixed bottom-20 left-4 z-40 flex flex-col gap-2';
  const statusClassName = isEmbedded
    ? 'absolute left-0 top-11 z-50 min-w-max rounded px-3 py-1 text-xs shadow-lg'
    : 'rounded px-3 py-1 text-xs';

  return (
    <div className={wrapperClassName}>
      <button
        disabled={!enabled}
        aria-pressed={state !== 'off'}
        onClick={state !== 'off' ? () => {
          if (sessionRef.current) finishingSessions.add(sessionRef.current.signal);
          stopListening();
        } : startListening}
        className={buttonClassName || `flex h-9 items-center gap-2 whitespace-nowrap rounded-xl px-3 text-sm font-semibold text-white shadow-xl transition-all ${ isListening ? 'bg-red-500 hover:bg-red-600' : 'bg-zinc-700 hover:bg-zinc-700' }`}
        aria-label={state !== 'off' ? 'Turn off subtitles' : 'Turn on subtitles'}
        title={state !== 'off' ? 'Turn off subtitles' : 'Turn on subtitles'}
      >
        <div
          className={`h-2.5 w-2.5 rounded-full ${ isListening ? 'animate-pulse bg-red-500' : 'bg-zinc-700' }`}
        />
        <span className={labelClassName}>Subtitles</span>
      </button>

      {error && (
        <div role="alert" className={`${statusClassName} bg-red-900/90 text-red-100`}>
          {error}{isPlanUpgradeError(error) && <> <Link href="/pricing" className="font-semibold underline underline-offset-2">View higher plans</Link></>}
        </div>
      )}

      {state !== 'off' && (
        <div className={`${statusClassName} bg-zinc-700/90 text-zinc-300`}>
          {isListening ? 'Listening…' : 'Starting subtitles…'}
        </div>
      )}
    </div>
  );
}

async function captureSpeech(
  meetingId: string, speaker: string, speakerId: string, signal: AbortSignal,
  listening: () => void, failed: (cause: unknown) => void,
) {
  let recognition: BrowserSpeechRecognition | null = null;
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let uploadQueue = Promise.resolve();
  let queuedSegments = 0;
  let segmentMs = RECORDER_SEGMENT_MS;
  let usingRecorder = false;
  const transport = new AbortController();

  const releaseRecognition = () => {
    if (!recognition) return;
    recognition.onstart = recognition.onend = recognition.onerror = recognition.onresult = null;
    try { recognition.abort(); } catch { /* Already stopped. */ }
    recognition = null;
  };
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    if (!finishingSessions.has(signal)) transport.abort();
    releaseRecognition();
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
  }, { once: true });

  async function upload(blob: Blob, durationSeconds: number) {
    const form = new FormData();
    form.append('audio', blob, 'chunk.' + getAudioExtension(blob.type));
    form.append('meetingId', meetingId);
    form.append('speakerName', speaker);
    form.append('speakerId', speakerId);
    form.append('durationSeconds', String(durationSeconds));
    const started = performance.now();
    const response = await fetch('/api/transcribe-audio', { method: 'POST', body: form, signal: transport.signal });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'Server transcription failed. Turn subtitles on to retry.');
    }
    // Batch processing can be slower than a three-second clip. Keep the
    // next clip long enough for the previous upload to finish.
    segmentMs = Math.min(20000, Math.max(RECORDER_SEGMENT_MS, performance.now() - started));
  }

  function recordSegment() {
    if (signal.aborted || !stream) return;
    try {
      const type = getSupportedAudioMimeType();
      recorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
      const current = recorder;
      const started = performance.now();
      const chunks: Blob[] = [];
      current.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      current.onerror = () => failed(new Error('Microphone recording was interrupted. Turn subtitles on to retry.'));
      current.onstop = () => {
        clearTimeout(timer);
        if (transport.signal.aborted) return;
        if (chunks.length) {
          const blob = new Blob(chunks, { type: current.mimeType || chunks[0].type });
          const duration = Math.max(1, Math.round((performance.now() - started) / 1000));
          queuedSegments++;
          if (queuedSegments > 20) {
            failed(new Error('Transcription is taking too long. Turn subtitles on to reconnect.'));
            return;
          }
          uploadQueue = uploadQueue.then(async () => {
            if (!transport.signal.aborted) await upload(blob, duration);
          }).catch(failed).finally(() => { queuedSegments--; });
        }
        if (signal.aborted) return;
        if (stream?.active) recordSegment();
        else failed(new Error('The microphone disconnected. Select a microphone and try again.'));
      };
      current.start();
      timer = setTimeout(() => { if (current.state === 'recording') current.stop(); }, segmentMs);
    } catch (cause) { failed(cause); }
  }

  async function startRecorder() {
    if (signal.aborted || usingRecorder) return;
    usingRecorder = true;
    clearTimeout(timer);
    releaseRecognition();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error(window.isSecureContext === false ? 'Open the meeting over HTTPS to use the microphone.' : 'This browser cannot record microphone audio for subtitles.');
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (signal.aborted) { stream.getTracks().forEach(track => track.stop()); return; }
    for (const track of stream.getAudioTracks()) track.onended = () => failed(new Error('The microphone disconnected. Select a microphone and try again.'));
    recordSegment();
    listening();
  }

  type Caption = { text: string; final: boolean; timestamp: number };
  const pending: Caption[] = [];
  let lastTimestamp = 0;
  const enqueue = (text: string, final: boolean) => {
    lastTimestamp = Math.max(lastTimestamp + 1, Date.now());
    pending.push({ text, final, timestamp: lastTimestamp });
  };
  let sending = false;
  async function publish() {
    if (sending) return;
    sending = true;
    try {
      while (pending.length && !transport.signal.aborted) {
        const caption = pending.shift()!;
        const response = await fetch('/api/captions/publish', {
          method: 'POST', signal: transport.signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ meetingId, speaker, speakerId, ...caption }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error || 'Subtitles could not be shared. Turn subtitles on to retry.');
        }
      }
    } catch (cause) { failed(cause); }
    finally { sending = false; }
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { await startRecorder(); return; }
  try {
    recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.onstart = () => { clearTimeout(timer); listening(); };
    let finalized = 0;
    let quickEnds = 0;
    let startedAt = Date.now();
    recognition.onresult = event => {
      if (signal.aborted) return;
      listening();
      let interim = '';
      for (let i = Math.max(event.resultIndex, finalized); i < event.results.length; ++i) {
        const result = event.results[i];
        const text = result[0]?.transcript.trim();
        if (!text) continue;
        if (pending.length && !pending[pending.length - 1].final) pending.pop();
        if (result.isFinal) {
          enqueue(text, true);
          finalized = i + 1;
        } else interim += text + ' ';
      }
      if (interim) enqueue(interim.trim(), false);
      void publish();
    };
    recognition.onerror = event => {
      if (signal.aborted || event.error === 'no-speech') return;
      if (event.error === 'not-allowed' || event.error === 'audio-capture') {
        failed(new Error('Check microphone access for this site and select an available microphone, then turn subtitles on again.'));
        return;
      }
      void startRecorder().catch(failed);
    };
    recognition.onend = () => {
      if (signal.aborted) return;
      finalized = 0;
      quickEnds = Date.now() - startedAt < 1000 ? quickEnds + 1 : 0;
      if (quickEnds >= 2) { void startRecorder().catch(failed); return; }
      timer = setTimeout(() => {
        startedAt = Date.now();
        try { recognition?.start(); } catch { void startRecorder().catch(failed); }
      }, 250);
    };
    timer = setTimeout(() => { void startRecorder().catch(failed); }, 12000);
    recognition.start();
  } catch { await startRecorder(); }
}

function getSupportedAudioMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }

  // Safari records AAC in MP4, while Chromium is most reliable with Opus in
  // WebM. Choosing the native container avoids uploads that cannot be decoded
  // by the transcription service.
  const isAppleWebKit = /applewebkit/i.test(navigator.userAgent) && !/chrome|chromium|android/i.test(navigator.userAgent);
  const mimeTypes = isAppleWebKit ? APPLE_RECORDER_MIME_TYPES : RECORDER_MIME_TYPES;
  return mimeTypes.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function getAudioExtension(mimeType: string) {
  const normalizedMimeType = mimeType.toLowerCase();

  if (normalizedMimeType.includes('ogg')) {
    return 'ogg';
  }

  if (normalizedMimeType.includes('mp4')) {
    return 'mp4';
  }

  return 'webm';
}

function normalizeSpeakerName(value?: string) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSpeakerId(value?: string) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9@._:-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || '';
}
