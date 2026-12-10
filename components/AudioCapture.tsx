'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { isPlanUpgradeError } from '@/components/UpgradeCallout';
import { getMeetingApprovalToken } from '@/lib/meeting-approval-client';
import { startLiveCaptionStream } from '@/lib/live-caption-stream';

interface AudioCaptureProps {
  meetingId: string;
  enabled?: boolean;
  className?: string;
  buttonClassName?: string;
  labelClassName?: string;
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
const SUBTITLE_HEARTBEAT_MS = 10_000;
const finishingSessions = new WeakSet<AbortSignal>();

type SubtitleSession = { controller: AbortController; pause: () => Promise<void> };

function formatSubtitleTime(remainingMs: number) {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function requestSubtitleSession(method: 'PUT' | 'PATCH' | 'DELETE', headers: Record<string, string>, body: string) {
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), method === 'PUT' ? 8000 : 5000);
  try {
    const response = await fetch('/api/captions/publish', { method, headers, body, signal: request.signal, keepalive: method === 'DELETE' });
    const result = await response.json().catch(() => ({}));
    return { response, result };
  } finally {
    clearTimeout(timeout);
  }
}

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
}: AudioCaptureProps) {
  const sessionRef = useRef<SubtitleSession | null>(null);
  const pendingPauseRef = useRef<Promise<void>>(Promise.resolve());
  const [state, setState] = useState<'off' | 'starting' | 'listening'>('off');
  const [error, setError] = useState('');
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

  const stopSession = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    session.controller.abort();
    pendingPauseRef.current = session.pause();
  }, []);

  useEffect(() => {
    setState('off');
    setError('');
    setRemainingMs(null);
    const onPageHide = () => { stopSession(); setState('off'); };
    window.addEventListener?.('pagehide', onPageHide);
    return () => {
      window.removeEventListener?.('pagehide', onPageHide);
      stopSession();
    };
  }, [enabled, meetingId, stopSession]);

  const startListening = async () => {
    if (!enabled || sessionRef.current) return;
    if (!globalThis.crypto?.randomUUID) {
      setError('Open the meeting over HTTPS to use subtitles.');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const sessionId = globalThis.crypto.randomUUID();
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getMeetingApprovalToken(meetingId)}`,
      'X-Subtitle-Session': sessionId,
    };
    const body = JSON.stringify({ meetingId });
    let needsPause = false;
    const activation = pendingPauseRef.current.then(async () => {
      if (signal.aborted) return;
      needsPause = true;
      const { response, result } = await requestSubtitleSession('PUT', headers, body);
      if (!response.ok) throw new Error(result.error || 'Could not check subtitle access. Try again.');
      needsPause = Number.isFinite(result.remainingMs);
      return result;
    });
    const session: SubtitleSession = {
      controller,
      async pause() {
        await activation.catch(() => {});
        if (!needsPause) return;
        // Keep the pause alive during navigation. The lease bounds usage if the tab disappears offline.
        for (let attempt = 0; attempt < 2; attempt++) {
          const pause = await requestSubtitleSession('DELETE', headers, body).catch(() => null);
          if (pause?.response.ok) {
            const { result } = pause;
            if (!sessionRef.current && Number.isFinite(result.remainingMs)) setRemainingMs(result.remainingMs);
            return;
          }
          if (pause && pause.response.status < 500) return;
        }
      },
    };
    sessionRef.current = session;
    setState('starting');
    setError('');
    const failed = (cause: unknown) => {
      if (sessionRef.current !== session || signal.aborted) return;
      setError(cause instanceof Error ? cause.message : 'Could not start subtitles. Try again.');
      stopSession();
      setState('off');
    };
    try {
      const access = await activation;
      if (signal.aborted || !access) return;
      if (Number.isFinite(access.remainingMs)) {
        let end = performance.now() + access.remainingMs;
        const update = () => {
          const remaining = Math.max(0, end - performance.now());
          setRemainingMs(remaining);
          if (remaining === 0) failed(new Error('Free subtitles have ended for this meeting. Upgrade to continue.'));
        };
        setRemainingMs(access.remainingMs);
        const countdown = setInterval(update, 1000);
        let heartbeat: ReturnType<typeof setTimeout>;
        const renew = async () => {
          try {
            const { response, result } = await requestSubtitleSession('PATCH', headers, body);
            if (signal.aborted) return;
            if (!response.ok && response.status < 500) {
              failed(new Error(result.error || 'The subtitle session ended. Turn subtitles on to resume.'));
              return;
            }
            if (response.ok && Number.isFinite(result.remainingMs)) {
              end = performance.now() + result.remainingMs;
              update();
            }
          } catch { /* Retry transient network failures while subtitles are on. */ }
          if (!signal.aborted) heartbeat = setTimeout(renew, SUBTITLE_HEARTBEAT_MS);
        };
        heartbeat = setTimeout(renew, SUBTITLE_HEARTBEAT_MS);
        signal.addEventListener('abort', () => { clearTimeout(heartbeat); clearInterval(countdown); }, { once: true });
      } else {
        setRemainingMs(null);
      }
      await captureSpeech(meetingId, sessionId, signal,
        () => { if (!signal.aborted) setState('listening'); }, failed);
    } catch (cause) { failed(cause); }
  };

  const isListening = state === 'listening';
  const isEmbedded = Boolean(className);
  const wrapperClassName = className || 'fixed bottom-20 left-4 z-40 flex flex-col gap-2';
  const statusClassName = isEmbedded
    ? 'absolute right-0 top-full z-50 mt-2 max-w-full rounded px-3 py-1 text-xs shadow-lg'
    : 'rounded px-3 py-1 text-xs';

  return (
    <div className={wrapperClassName}>
      <button
        disabled={!enabled}
        aria-pressed={state !== 'off'}
        onClick={state !== 'off' ? () => {
          if (sessionRef.current) finishingSessions.add(sessionRef.current.controller.signal);
          stopSession();
          setState('off');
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

      {!error && (state !== 'off' || remainingMs !== null) && (
        <div className={`${statusClassName} bg-zinc-700/90 text-zinc-300`}>
          {state === 'starting' ? 'Starting subtitles…' : remainingMs === null ? 'Listening…'
            : `Free subtitles ${formatSubtitleTime(remainingMs)} left${state === 'off' ? ' · Paused' : ''}`}
        </div>
      )}
    </div>
  );
}

async function captureSpeech(
  meetingId: string, sessionId: string, signal: AbortSignal,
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

  async function upload(blob: Blob, durationSeconds: number, capturedAt: number) {
    const form = new FormData();
    form.append('audio', blob, 'chunk.' + getAudioExtension(blob.type));
    form.append('meetingId', meetingId);
    form.append('durationSeconds', String(durationSeconds));
    form.append('capturedAt', String(capturedAt));
    const started = performance.now();
    const response = await fetch('/api/transcribe-audio', {
      method: 'POST', body: form, signal: transport.signal,
      headers: { Authorization: `Bearer ${getMeetingApprovalToken(meetingId)}`, 'X-Subtitle-Session': sessionId },
    });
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
      const capturedAt = Date.now();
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
            if (!transport.signal.aborted) await upload(blob, duration, capturedAt);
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
        const send = () => fetch('/api/captions/publish', {
          method: 'POST', signal: transport.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getMeetingApprovalToken(meetingId)}`, 'X-Subtitle-Session': sessionId },
          body: JSON.stringify({ meetingId, ...caption }),
        });
        let response = await send().catch(() => null);
        if ((!response || response.status >= 500) && !transport.signal.aborted && caption.final) response = await send();
        if (!response || response.status >= 500 && !caption.final) continue;
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error || 'Subtitles could not be shared. Turn subtitles on to retry.');
        }
      }
    } catch (cause) { failed(cause); }
    finally { sending = false; }
  }

  let usingStream = false;
  async function startServerCapture() {
    if (signal.aborted || usingStream || usingRecorder) return;
    usingStream = true;
    clearTimeout(timer);
    releaseRecognition();
    try {
      await startLiveCaptionStream(meetingId, signal, (text, final) => {
        if (pending.length && !pending[pending.length - 1].final) pending.pop();
        enqueue(text, final);
        void publish();
      }, () => { void startRecorder().catch(failed); }, sessionId);
      if (!signal.aborted) listening();
    } catch {
      if (!signal.aborted) await startRecorder();
    }
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { await startServerCapture(); return; }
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
      if (pending.length && !pending[pending.length - 1].final) pending.pop();
      const interim: string[] = [];
      // resultIndex only marks what changed. Earlier interim results are still
      // part of the current sentence and must be included in its replacement.
      for (let i = finalized; i < event.results.length; ++i) {
        const result = event.results[i];
        const text = result[0]?.transcript.trim();
        if (!text) continue;
        if (result.isFinal) {
          enqueue(text, true);
          finalized = i + 1;
        } else interim.push(text);
      }
      if (interim.length) enqueue(interim.join(' '), false);
      void publish();
    };
    recognition.onerror = event => {
      if (signal.aborted || event.error === 'no-speech') return;
      void startServerCapture().catch(failed);
    };
    recognition.onend = () => {
      if (signal.aborted) return;
      finalized = 0;
      quickEnds = Date.now() - startedAt < 1000 ? quickEnds + 1 : 0;
      if (quickEnds >= 2) { void startServerCapture().catch(failed); return; }
      timer = setTimeout(() => {
        startedAt = Date.now();
        try { recognition?.start(); } catch { void startServerCapture().catch(failed); }
      }, 250);
    };
    timer = setTimeout(() => { void startServerCapture().catch(failed); }, 12000);
    recognition.start();
  } catch { await startServerCapture(); }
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
