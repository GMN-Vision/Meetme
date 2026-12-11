'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

import { readApiResponse } from '@/lib/api-response';

type ServerRecording = { recordingId?: string; status: string; startedAt?: string; error?: string; maxDurationSeconds?: number };
export function useRecording(roomName: string) {
  const [recording, setRecording] = useState<ServerRecording | null>(null);
  const [canRecord, setCanRecord] = useState(false);
  const [canStop, setCanStop] = useState(false);
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [now, setNow] = useState(Date.now());
  const roomRef = useRef(roomName);
  roomRef.current = roomName;
  const commandPending = useRef(false);
  const statusGeneration = useRef(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!roomName) return;
    const generation = statusGeneration.current;
    const response = await fetch('/api/recording/status?roomName=' + encodeURIComponent(roomName), { cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000) });
    const body = await readApiResponse(response, 'Unable to load recording status');
    if (!('recording' in body) || typeof body.canRecord !== 'boolean') throw new Error('Recording status is incomplete.');
    if (roomRef.current !== roomName || signal?.aborted || commandPending.current || generation !== statusGeneration.current) return;
    setStatusLoaded(true);
    if (body.workerConfirmed !== false) setStatusError(null);
    setRecording(body.recording || null);
    setCanRecord(Boolean(body.canRecord));
    setCanStop(Boolean(body.canStop));
    setUnavailableReason(body.unavailableReason || null);
    return body.workerConfirmed !== false;
  }, [roomName]);
  useEffect(() => {
    setRecording(null); setCanRecord(false); setCanStop(false); setUnavailableReason(null); setError(null);
    setStatusLoaded(false); setStatusError(null);
    if (!roomName) return;
    const controller = new AbortController();
    let inFlight = false;
    let failures = 0;
    const poll = async () => {
      if (inFlight || commandPending.current || controller.signal.aborted) return;
      inFlight = true;
      try {
        const confirmed = await refresh(controller.signal);
        if (confirmed !== undefined) failures = confirmed ? 0 : failures + 1;
      } catch { failures++; }
      finally {
        inFlight = false;
        if (!controller.signal.aborted && !commandPending.current && failures >= 3) {
          setStatusError('Recording status could not be confirmed. Retrying automatically…');
        }
      }
    };
    void poll();
    const interval = setInterval(poll, 5000);
    if (typeof window !== 'undefined') window.addEventListener('online', poll);
    return () => {
      controller.abort();
      clearInterval(interval);
      if (typeof window !== 'undefined') window.removeEventListener('online', poll);
    };
  }, [roomName, refresh]);
  useEffect(() => {
    if (recording?.status !== 'recording' || !recording.startedAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [recording?.status, recording?.startedAt]);
  const command = useCallback(async (action: 'start' | 'stop', room = roomName) => {
    if (commandPending.current) return;
    if (action === 'start' && statusLoaded && !canRecord) {
      setError(unavailableReason || 'Only the meeting host can start recording.');
      return;
    }
    commandPending.current = true;
    statusGeneration.current += 1;
    setLoading(true); setError(null);
    try {
      const response = await fetch('/api/recording/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomName: room }),
      });
      const body = await response.json().catch(() => ({}));
      if (roomRef.current !== roomName) return;
      if (body.code === 'RECORDING_NOT_CONFIGURED') {
        setCanRecord(false);
        setUnavailableReason(body.error);
      }
      if (!response.ok || !('recording' in body)) throw new Error(body.error || 'Recording request failed. Please try again.');
      setRecording(body.recording || null);
      setCanStop(['starting', 'recording'].includes(body.recording?.status));
    } catch (err: any) { setError(err.message); }
    finally { statusGeneration.current += 1; commandPending.current = false; setLoading(false); void refresh().catch(() => {}); }
  }, [roomName, statusLoaded, canRecord, unavailableReason, refresh]);
  const elapsedSeconds = recording?.startedAt ? Math.max(0, Math.floor((now - Date.parse(recording.startedAt)) / 1000)) : 0;
  const isRecording = recording?.status === 'recording';
  const startRecording = useCallback((room: string) => command('start', room), [command]);
  const stopRecording = useCallback((room?: string) => command('stop', room), [command]);
  return {
    isRecording, canRecord, canStop, unavailableReason, recordingId: recording?.recordingId || null,
    status: recording?.status || 'idle',
    loading: loading || recording?.status === 'processing',
    error: error || statusError, failureReason: recording?.status === 'failed' ? recording.error : null, elapsedSeconds,
    elapsedTime: [Math.floor(elapsedSeconds / 3600), Math.floor(elapsedSeconds / 60) % 60, elapsedSeconds % 60].map(n => String(n).padStart(2, '0')).join(':'),
    startRecording,
    stopRecording,
    clearError: () => { setError(null); setStatusError(null); },
  };
}
