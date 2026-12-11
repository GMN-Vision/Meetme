'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { resolveMeetingAiSocketUrl, resolveMeetingAiSocketUrls } from '@/lib/meeting-ai-client';
import { getMeetingApprovalToken } from '@/lib/meeting-approval-client';

type Caption = {
  speakerId: string;
  text: string;
  isFinal: boolean;
  timestamp: number;
  receivedAt: number;
  expiresAt: number;
};

type SummaryAction = {
  description?: string;
  item?: string;
  assignee?: string;
  owner?: string;
};

type CaptionMessage = {
  type?: 'caption' | 'connected' | 'cleared' | 'summary';
  summary?: string | {
    summary?: string;
    text?: string;
    keyNotes?: string[];
    keyDecisions?: string[];
    actionItems?: SummaryAction[];
    actions?: SummaryAction[];
  };
  keyNotes?: string[];
  keyDecisions?: string[];
  actionItems?: SummaryAction[];
  actions?: SummaryAction[];
  text?: string;
  speaker?: string;
  speakerId?: string;
  final?: boolean;
  timestamp?: number;
};

type SummaryCard = {
  text: string;
  keyNotes: string[];
  keyDecisions: string[];
  actions: Array<{ description: string; assignee?: string }>;
  timestamp: number;
};

const PARTIAL_IDLE_MS = 8000;

interface CaptionOverlayProps {
  meetingId: string;
  className?: string;
  portalTarget?: HTMLElement | null;
  onCaption?: (caption: {
    text: string;
    speaker: string;
    speakerId: string;
    final: boolean;
    timestamp: number;
  }) => void;
  onSummary?: (summary: SummaryCard) => void;
}

function updateCaption(current: Caption | null, incoming: Omit<Caption, 'expiresAt'>): Caption {
  if (current?.speakerId === incoming.speakerId && incoming.timestamp < current.timestamp) return current;

  // Several finalized segments can arrive together in one history poll.
  const joinsPrevious = current?.isFinal && incoming.isFinal &&
    current.speakerId === incoming.speakerId && incoming.receivedAt - current.receivedAt < 100;
  const text = joinsPrevious ? current.text + ' ' + incoming.text : incoming.text;
  const readingTime = Math.min(20000, Math.max(3500, text.length * 55));
  return { ...incoming, text, expiresAt: incoming.receivedAt + (incoming.isFinal ? readingTime : PARTIAL_IDLE_MS) };
}

export function CaptionOverlay({ meetingId, portalTarget, onCaption, onSummary }: CaptionOverlayProps) {
  const [connected, setConnected] = useState(false);
  const [visibleCaption, setVisibleCaption] = useState<Caption | null>(null);
  // opt-in debug mode via URL param ?capdebug=1 or ?captions_debug=1
  const debugMode = typeof window !== 'undefined' && (
    new URLSearchParams(window.location.search).get('capdebug') === '1' ||
    new URLSearchParams(window.location.search).get('captions_debug') === '1'
  );
  const captionsEnabled = true;

  const socketUrl = useMemo(() => resolveMeetingAiSocketUrl(meetingId), [meetingId]);
  const socketUrlCandidates = useMemo(() => resolveMeetingAiSocketUrls(meetingId), [meetingId]);
  const [retryTick, setRetryTick] = useState(0);
  const attemptRef = useRef(0);
  const portalElRef = useRef<HTMLElement | null>(null);
  const processedIdsRef = useRef(new Set<string>());
  const socketRef = useRef<WebSocket | null>(null);
  const successfulSocketUrlRef = useRef<string | null>(null);
  const lastHistoryTimestampRef = useRef(0);
  const lastRoomTimestampRef = useRef(0);
  const pendingCaption = useRef<Caption | null>(null);
  const renderFrame = useRef<number | null>(null);
  useEffect(() => () => {
    if (renderFrame.current !== null) cancelAnimationFrame(renderFrame.current);
    renderFrame.current = null;
    pendingCaption.current = null;
  }, [meetingId]);
  const handlers = useRef({ onCaption, onSummary });
  useEffect(() => { handlers.current = { onCaption, onSummary }; }, [onCaption, onSummary]);

  const processIncomingCaptionMessage = (payload: CaptionMessage) => {
    // Handle summary broadcasts from the server
    if (payload.type === 'summary') {
      try {
        const summaryObj = payload.summary && typeof payload.summary === 'object' ? payload.summary : null;
        const summaryText = typeof payload.summary === 'string'
          ? payload.summary
          : summaryObj?.summary || summaryObj?.text || '';
        const normalizeStringArray = (items: unknown) => Array.isArray(items)
          ? items.map((item) => String(item || '').trim()).filter(Boolean)
          : [];
        const keyNotes = normalizeStringArray(payload.keyNotes || summaryObj?.keyNotes);
        const keyDecisions = normalizeStringArray(payload.keyDecisions || summaryObj?.keyDecisions);
        const rawActions = Array.isArray(payload.actionItems)
          ? payload.actionItems
          : Array.isArray(payload.actions)
            ? payload.actions
            : Array.isArray(summaryObj?.actionItems)
              ? summaryObj.actionItems
              : Array.isArray(summaryObj?.actions)
                ? summaryObj.actions
                : [];
        const actions = rawActions
          .map((item) => ({
            description: String(item?.description || item?.item || '').trim(),
            assignee: item?.assignee || item?.owner ? String(item.assignee || item.owner).trim() : undefined,
          }))
          .filter((item) => item.description.length > 0)
          .slice(0, 4);

        const normalizedText = String(summaryText || '').trim();
        if (normalizedText && typeof window !== 'undefined') {
          const summaryPayload = {
            text: normalizedText,
            keyNotes,
            keyDecisions,
            actions,
            timestamp: Date.now(),
          };

          handlers.current.onSummary?.(summaryPayload);

          window.dispatchEvent(
            new CustomEvent('open-ai-summary', {
              detail: {
                meetingId,
                summary: summaryPayload,
                autoOpen: false,
              },
            })
          );
        }
      } catch (err) {
        console.error('[captions] Error processing summary payload', err);
      }
      return;
    }

    if (payload.type === 'connected') {
      console.log('[captions] ✅ Server confirmed connection for:', meetingId);
      return;
    }

    if (payload.type === 'cleared') {
      console.log('[captions] 🗑️  Captions cleared');
      processedIdsRef.current.clear();
      lastHistoryTimestampRef.current = 0;
      pendingCaption.current = null;
      setVisibleCaption(null);
      return;
    }

    if (payload.type !== 'caption') {
      console.log('[captions] 🔹 Received message type:', payload.type);
      return;
    }

    if (!payload.text || !String(payload.text).trim()) {
      console.warn('[captions] ⚠️  Invalid caption (missing text):', payload);
      return;
    }

    const speakerId = payload.speakerId || payload.speaker || 'speaker';
    const speakerName = payload.speaker || (speakerId === 'speaker' ? 'Speaker' : `Speaker ${speakerId}`);
    const captionTimestamp = typeof payload.timestamp === 'number' ? payload.timestamp : Date.now();
    const eventId = JSON.stringify([speakerId, captionTimestamp, Boolean(payload.final), payload.text]);

    if (processedIdsRef.current.has(eventId)) {
      return;
    }

    processedIdsRef.current.add(eventId);
    if (processedIdsRef.current.size > 256) processedIdsRef.current.delete(processedIdsRef.current.values().next().value!);

    handlers.current.onCaption?.({
      text: String(payload.text || '').trim(),
      speaker: speakerName,
      speakerId,
      final: Boolean(payload.final),
      timestamp: captionTimestamp,
    });

    const label = payload.final ? 'FINAL' : 'PARTIAL';
    if (debugMode) console.log(`[captions] ${label} from ${speakerName}`);
    const incoming = {
      speakerId, text: String(payload.text).trim(), isFinal: Boolean(payload.final),
      timestamp: captionTimestamp, receivedAt: Date.now(),
    };
    pendingCaption.current = updateCaption(pendingCaption.current, incoming);
    const paint = () => {
      renderFrame.current = null;
      setVisibleCaption(pendingCaption.current);
    };
    if (typeof requestAnimationFrame !== 'function') paint();
    else if (renderFrame.current === null) renderFrame.current = requestAnimationFrame(paint);
  };

  // WebSocket connection
  useEffect(() => {
    if (!captionsEnabled) {
      return;
    }

    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let candidateIndex = 0;

    const candidates = successfulSocketUrlRef.current
      ? [successfulSocketUrlRef.current, ...socketUrlCandidates.filter((url) => url !== successfulSocketUrlRef.current)]
      : socketUrlCandidates;

    const clearRetryTimer = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) {
        return;
      }

      candidateIndex += 1;

      if (candidateIndex >= candidates.length) {
        candidateIndex = 0;
        const attempt = ++attemptRef.current;
        const delay = Math.min(8000, 500 * 2 ** (attempt - 1));
        retryTimer = setTimeout(() => setRetryTick((tick) => tick + 1), delay);
        return;
      }

      retryTimer = setTimeout(connect, 100);
    };

    const connect = () => {
      if (disposed || candidates.length === 0) {
        return;
      }

      const currentUrl = candidates[Math.min(candidateIndex, candidates.length - 1)];
      if (!currentUrl) {
        return;
      }

      if (typeof WebSocket === 'undefined') return;
      let socket: WebSocket;
      try { socket = new WebSocket(currentUrl); }
      catch { scheduleReconnect(); return; }
      socketRef.current = socket;
      let retryScheduled = false;

      const markFailureAndRetry = () => {
        if (disposed || retryScheduled || socketRef.current !== socket) {
          return;
        }

        retryScheduled = true;
        setConnected(false);
        try { socket.close(); } catch (_) {}
        scheduleReconnect();
      };

      socket.addEventListener('open', () => {
        successfulSocketUrlRef.current = currentUrl;
        console.log('[captions] ✅ Connected to:', currentUrl);
        if (disposed) return;

        attemptRef.current = 0;
        setConnected(true);
        socket.send(JSON.stringify({ type: 'join', meetingId }));
        console.log('[captions] 📤 Sent join message for:', meetingId);
      });

      socket.addEventListener('message', (event) => {
        if (disposed || socketRef.current !== socket) return;
        try {
          const payload = JSON.parse(event.data) as CaptionMessage;
          processIncomingCaptionMessage(payload);
        } catch (err) {
          console.error('[captions] Parse error:', err);
        }
      });

      socket.addEventListener('close', () => {
        console.log('[captions] ❌ Disconnected from server');
        markFailureAndRetry();
      });

      socket.addEventListener('error', (e) => {
        console.error('[captions] ❌ WebSocket error:', e);
        markFailureAndRetry();
      });
    };

    connect();

    return () => {
      disposed = true;
      const activeSocket = socketRef.current;
      socketRef.current = null;
      clearRetryTimer();
      try { activeSocket?.close(); } catch (_) {}
    };
  }, [meetingId, socketUrlCandidates, retryTick, captionsEnabled]);

  useEffect(() => {
    if (!captionsEnabled) {
      return;
    }

    const controller = new AbortController();
    let inFlight = false;

    const pollHistory = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const query = new URLSearchParams({ meetingId, after: String(lastHistoryTimestampRef.current), roomAfter: String(lastRoomTimestampRef.current) });
        const response = await fetch(`/api/captions/history?${query}`, {
          cache: 'no-store', signal: controller.signal,
          headers: { Authorization: `Bearer ${getMeetingApprovalToken(meetingId)}` },
        });

        if (!response.ok) {
          return;
        }

        const data = await response.json();
        const history = Array.isArray(data?.captions) ? data.captions : [];

        for (const item of history) {
          if (controller.signal.aborted) {
            return;
          }

          processIncomingCaptionMessage(item);
          if (Number.isFinite(item.receivedAt)) lastHistoryTimestampRef.current = Math.max(lastHistoryTimestampRef.current, item.receivedAt);
        }
        for (const item of Array.isArray(data?.roomCaptions) ? data.roomCaptions : []) {
          if (controller.signal.aborted) return;
          processIncomingCaptionMessage(item);
          if (Number.isFinite(item.receivedAt)) lastRoomTimestampRef.current = Math.max(lastRoomTimestampRef.current, item.receivedAt);
        }
      } catch {
        // polling fallback is best-effort only
      } finally {
        inFlight = false;
      }
    };

    pollHistory();
    const timer = setInterval(pollHistory, 1000);

    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [captionsEnabled, meetingId]);

  useEffect(() => {
    if (!visibleCaption) return;
    const timer = setTimeout(() => {
      if (pendingCaption.current === visibleCaption) {
        pendingCaption.current = null;
        setVisibleCaption(null);
      }
    }, Math.max(0, visibleCaption.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [visibleCaption]);

  // Portal setup
  useEffect(() => {
    if (portalTarget) {
      portalElRef.current = portalTarget;
      return () => {
        portalElRef.current = null;
      };
    }

    try {
      const id = `captions-portal-${meetingId}`;
      let el = document.getElementById(id) as HTMLElement | null;

      if (!el) {
        el = document.createElement('div');
        el.id = id;
        el.style.position = 'fixed';
        el.style.left = '0';
        el.style.top = '0';
        el.style.width = '100%';
        el.style.height = '100%';
        el.style.pointerEvents = 'none';
        el.style.zIndex = String(2147483647);
        document.body.appendChild(el);
      }

      portalElRef.current = el;

      return () => {
        if (el?.parentElement) {
          try { el.parentElement.removeChild(el); } catch (_) {}
        }
        portalElRef.current = null;
      };
    } catch (_) {
      portalElRef.current = null;
    }
  }, [meetingId, portalTarget]);

  // Render overlay
  const overlay = (
    <div
      className={`${portalTarget ? 'absolute' : 'fixed'} inset-0 z-40 flex items-end justify-center px-3 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+112px)] pointer-events-none sm:px-6 sm:pb-[calc(env(safe-area-inset-bottom,0px)+92px)]`}
    >
      {debugMode && (
        <div className="fixed left-4 top-20 z-[2147483650] pointer-events-auto">
          <div className="rounded-md bg-black/80 px-3 py-2 text-xs text-white shadow"> 
            <div><strong>Captions Debug</strong></div>
            <div className="mt-1">URL: <span className="font-mono break-all">{socketUrl}</span></div>
            <div>Status: {connected ? 'connected' : 'disconnected'}</div>
          </div>
        </div>
      )}

      {visibleCaption && (
        <div
          className="pointer-events-auto max-h-full max-w-full overflow-y-auto overscroll-contain rounded-md bg-black/75 text-center sm:max-w-4xl"
          tabIndex={0}
          role="log"
          aria-label="Subtitles"
          aria-live="polite"
          aria-relevant="additions text"
          aria-atomic="true"
        >
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] px-2.5 py-1.5 text-base font-medium leading-snug text-white sm:text-lg sm:leading-7">
            {visibleCaption.text}
          </p>
        </div>
      )}
    </div>
  );

  if (portalElRef.current) {
    try {
      return createPortal(overlay, portalElRef.current);
    } catch (_) {
      return overlay;
    }
  }

  return overlay;
}
