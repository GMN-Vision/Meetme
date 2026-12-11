'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { readApiResponse } from '@/lib/api-response';

type Presentation = { path: string; name: string; page: number; isPresenter: boolean; updatedAt: string };
const changedMessage = 'melanam:presentation-changed';

export function useMeetingPresentation(meetingId: string, participantKey: string, enabled: boolean, api: any, token: string) {
  const [presentation, setPresentation] = useState<Presentation | null>(null);
  const revision = useRef(0);
  const writing = useRef(false);
  const reconcile = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled || !token) return;
    let request: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;
    const refresh = async () => {
      if (closed) return;
      clearTimeout(timer);
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const generation = revision.current;
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch('/api/meeting-presentation?meetingId=' + encodeURIComponent(meetingId), {
          headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: controller.signal,
        });
        const result = await readApiResponse(response, 'Could not refresh the presentation');
        if (!controller.signal.aborted && generation === revision.current && !writing.current && 'presentation' in result) {
          const next = result.presentation as Presentation | null;
          setPresentation(current => current?.path === next?.path && current?.updatedAt === next?.updatedAt &&
            current?.page === next?.page && current?.isPresenter === next?.isPresenter ? current : next);
        }
      } catch { /* Retain the last confirmed viewer until the next reconciliation. */ }
      finally {
        clearTimeout(timeout);
        if (!closed && request === controller) timer = setTimeout(refresh, 3000);
      }
    };
    const onMessage = (event: { eventData?: { text?: string } }) => {
      if (event?.eventData?.text === changedMessage) void refresh();
    };
    reconcile.current = refresh;
    void refresh();
    api?.addEventListener?.('endpointTextMessageReceived', onMessage);
    window.addEventListener('online', refresh);
    return () => {
      closed = true;
      revision.current++;
      writing.current = false;
      reconcile.current = () => {};
      clearTimeout(timer);
      request?.abort();
      api?.removeListener?.('endpointTextMessageReceived', onMessage);
      window.removeEventListener('online', refresh);
    };
  }, [api, enabled, meetingId, participantKey, token]);

  const mutate = useCallback(async (method: 'POST' | 'PATCH', fields: Record<string, unknown>) => {
    if (!token) throw new Error('Your meeting document access has expired. Rejoin and try again.');
    const generation = ++revision.current;
    writing.current = true;
    const stopping = fields.path === null;
    if (stopping) setPresentation(null);
    try {
      const response = await fetch('/api/meeting-presentation', {
        method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ meetingId, ...fields }), signal: AbortSignal.timeout(15000),
      });
      const body = await readApiResponse(response, 'Could not update the presentation');
      if (!('presentation' in body)) throw new Error('The presentation update was not confirmed.');
      if (revision.current === generation) setPresentation(body.presentation);
      try { api?.executeCommand?.('sendEndpointTextMessage', '', changedMessage); }
      catch { /* Peers also reconcile after reconnecting and on their regular poll. */ }
    } catch (error) {
      if (stopping && revision.current === generation) setPresentation(presentation);
      throw error;
    } finally {
      if (revision.current === generation) { writing.current = false; reconcile.current(); }
    }
  }, [meetingId, token, api, presentation]);

  const updatePresentation = (path: string | null, approvalId?: string) => mutate('POST', path === null
    ? { path, expectedPath: presentation?.path, startedAt: presentation?.updatedAt }
    : { path, approvalId });
  const changePresentationPage = (page: number) => mutate('PATCH', {
    path: presentation?.path, startedAt: presentation?.updatedAt, page,
  });
  return { sharedPresentation: presentation, updatePresentation, changePresentationPage };
}
