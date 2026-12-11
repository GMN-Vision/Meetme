'use client';

import { useEffect, useRef } from 'react';
import {
  JITSI_PLAYLIST_PLAY_EVENT,
  JITSI_PLAYLIST_STOP_EVENT,
  JITSI_HANGUP_BUTTON,
  JITSI_PRESENT_EVENT,
  JITSI_RECORDING_BUTTON,
  JITSI_SCREEN_SHARE_BUTTON,
  JITSI_CAMERA_BUTTON,
  JITSI_SHARED_VIDEO_BUTTON,
  getSharedVideoUrl,
} from '@/lib/jitsi-features';
import { getPresentationKind } from '@/lib/shared-file-types';
import { normalizeVideoUrl } from '@/lib/video-playlist';
import { consumeClientApproval } from '@/lib/meeting-approval-client';

interface Props {
  api: any;
  meetingId: string;
  participantKey: string;
  isHost?: boolean;
  onPresentationError?: (message: string) => void;
  /** Open the app playlist when Jitsi's Share video button is pressed. */
  onPlaylistRequested?: () => void;
  /** Toggle Melanam server recording when Jitsi's recording button is pressed. */
  onRecordingRequested?: () => void;
  /** Leave through the app so the host can finish the meeting safely. */
  onHangupRequested?: () => void;
  /** Publish a document to the in-room viewer. */
  onDocumentRequested?: (path: string, approvalId?: string) => Promise<void>;
  onScreenRequested?: () => void;
}

/** Connect uploads to Jitsi's native stage without adding another toolbar. */
export default function JitsiPresentationControls({
  api,
  meetingId,
  participantKey,
  isHost = false,
  onPresentationError,
  onPlaylistRequested,
  onRecordingRequested,
  onHangupRequested,
  onDocumentRequested,
  onScreenRequested,
}: Props) {
  const callbacks = useRef({ onDocumentRequested, onPlaylistRequested, onRecordingRequested, onHangupRequested, onScreenRequested, onPresentationError, isHost });
  useEffect(() => {
    callbacks.current = { onDocumentRequested, onPlaylistRequested, onRecordingRequested, onHangupRequested, onScreenRequested, onPresentationError, isHost };
  }, [onDocumentRequested, onPlaylistRequested, onRecordingRequested, onHangupRequested, onScreenRequested, onPresentationError, isHost]);
  useEffect(() => {
    let disposed = false;
    if (!api) return;
    let joinedMeeting = false;
    let meetingClosed = false;
    let sharingVideo = false;
    let cameraBusy = false;
    const toggleCamera = async () => {
      if (cameraBusy) return;
      cameraBusy = true;
      try {
        let before: boolean | null = null;
        try { if (typeof api.isVideoMuted === 'function') before = await api.isVideoMuted(); } catch { /* Older Jitsi builds can still toggle the camera. */ }
        api.executeCommand('toggleVideo');
        if (typeof before === 'boolean' && typeof api.isVideoMuted === 'function') {
          await new Promise(resolve => setTimeout(resolve, 1200));
          if (await api.isVideoMuted() === before) {
            api.executeCommand('toggleVideo');
            await new Promise(resolve => setTimeout(resolve, 1200));
            if (await api.isVideoMuted() === before) {
              callbacks.current.onPresentationError?.('The camera did not change state. Check the camera control in Jitsi settings.');
            }
          }
        }
      } catch {
        callbacks.current.onPresentationError?.('The camera could not be changed. Check camera permissions and try again.');
      } finally { cameraBusy = false; }
    };
    const joined = () => { joinedMeeting = true; meetingClosed = false; };
    const closed = () => { joinedMeeting = false; meetingClosed = true; sharingVideo = false; };
    const startVideo = (url: string) => {
      if (disposed || meetingClosed) return;
      if (sharingVideo) {
        api.executeCommand('stopShareVideo');
        sharingVideo = false;
      }
      api.executeCommand('startShareVideo', url);
      sharingVideo = true;
      api.executeCommand('setTileView', false);
    };
    const present = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!joinedMeeting || detail?.meetingId !== meetingId || typeof detail?.path !== 'string') return;
      try {
        const kind = getPresentationKind(detail.name || 'video.mp4');
        if (!kind) return;
        if (kind !== 'media') {
          if (!callbacks.current.onDocumentRequested) return;
          void callbacks.current.onDocumentRequested(detail.path, detail.approvalId);
          detail.message = 'Opening the document in the meeting for everyone.';
          event.preventDefault();
          return;
        }
        if (!callbacks.current.isHost) {
          if (!detail.approvalId) { detail.message = 'Host approval is required to present this file.'; return; }
          event.preventDefault();
          detail.message = 'Opening the approved media in the meeting.';
          void consumeClientApproval(meetingId, detail.approvalId, 'present', { path: detail.path })
            .then(() => startVideo(getSharedVideoUrl(detail.path, window.location.origin)))
            .catch(error => callbacks.current.onPresentationError?.(error instanceof Error ? error.message : 'Host approval is required to present this file.'));
          return;
        }
        startVideo(getSharedVideoUrl(detail.path, window.location.origin));
        event.preventDefault();
      } catch {
        // The Files panel reports an unhandled request to the participant.
      }
    };
    const playPlaylistVideo = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (meetingClosed || detail?.meetingId !== meetingId || typeof detail?.url !== 'string') return;
      const url = normalizeVideoUrl(detail.url);
      if (!url) return;
      if (!callbacks.current.isHost) {
        event.preventDefault();
        void fetch(`/api/video-playlist?meetingId=${encodeURIComponent(meetingId)}`, { cache: 'no-store' })
          .then(async response => {
            if (!response.ok) throw new Error('Could not verify the approved video.');
            const result = await response.json();
            const playlist = result.playlist;
            const approvedUrl = playlist?.playing ? playlist?.items?.[playlist.currentIndex]?.url : '';
            if (normalizeVideoUrl(approvedUrl || '') !== url) throw new Error('Host approval is required to play this video.');
            startVideo(url);
          })
          .catch(error => callbacks.current.onPresentationError?.(error instanceof Error ? error.message : 'Host approval is required to play this video.'));
        return;
      }
      try {
        startVideo(url);
        detail.message = 'Video started in the meeting.';
        event.preventDefault();
      } catch {
        detail.message = 'The meeting is not ready to play videos yet.';
      }
    };
    const stopPlaylistVideo = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!callbacks.current.isHost || meetingClosed || detail?.meetingId !== meetingId) return;
      try {
        api.executeCommand('stopShareVideo');
        sharingVideo = false;
        event.preventDefault();
      } catch { /* The meeting reports that shared video is unavailable. */ }
    };
    // buttonsWithNotifyClick makes Jitsi report its own toolbar presses
    // instead of running the built-in Share video dialog or recorder.
    const toolbarButtonClicked = (event: { key?: string; button?: string }) => {
      const key = event?.key || event?.button;
      if (key === JITSI_SHARED_VIDEO_BUTTON) callbacks.current.onPlaylistRequested?.();
      if (key === JITSI_RECORDING_BUTTON) callbacks.current.onRecordingRequested?.();
      if (key === JITSI_HANGUP_BUTTON) callbacks.current.onHangupRequested?.();
      if (key === JITSI_SCREEN_SHARE_BUTTON) callbacks.current.onScreenRequested?.();
      if (key === JITSI_CAMERA_BUTTON) void toggleCamera();
    };
    api.addEventListener('videoConferenceJoined', joined);
    api.addEventListener('readyToClose', closed);
    api.addEventListener('toolbarButtonClicked', toolbarButtonClicked);
    window.addEventListener(JITSI_PRESENT_EVENT, present);
    window.addEventListener(JITSI_PLAYLIST_PLAY_EVENT, playPlaylistVideo);
    window.addEventListener(JITSI_PLAYLIST_STOP_EVENT, stopPlaylistVideo);
    return () => {
      disposed = true;
      api.removeListener?.('videoConferenceJoined', joined);
      api.removeListener?.('readyToClose', closed);
      api.removeListener?.('toolbarButtonClicked', toolbarButtonClicked);
      window.removeEventListener(JITSI_PRESENT_EVENT, present);
      window.removeEventListener(JITSI_PLAYLIST_PLAY_EVENT, playPlaylistVideo);
      window.removeEventListener(JITSI_PLAYLIST_STOP_EVENT, stopPlaylistVideo);
    };
  }, [api, meetingId, participantKey]);

  return null;
}
