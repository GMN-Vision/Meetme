'use client';

import { Skeleton } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import { readApiResponse } from '@/lib/api-response';
import { uploadSharedFile } from '@/lib/file-upload-client';
import { getPresentationKind, sharedFileExtension } from '@/lib/shared-file-types';
import {
  JITSI_SCREEN_REQUEST_EVENT,
  getSharedVideoUrl,
} from '@/lib/jitsi-features';

declare global {
  interface Window {
    DocsAPI?: {
      DocEditor: new (
        elementId: string,
        config: Record<string, any>,
      ) => {
        destroyEditor?: () => void;
      };
    };
  }
}

const OMNIEDIT_API =
  'https://docs.melanam.com/web-apps/apps/api/documents/api.js';

function loadOmniEditApi(): Promise<void> {
  if (window.DocsAPI?.DocEditor) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(
      'omniedit-api-script',
    ) as HTMLScriptElement | null;

    const script = existing || document.createElement('script');

    const onLoad = () => {
      if (window.DocsAPI?.DocEditor) {
        resolve();
      } else {
        reject(new Error('The document editor API did not initialize.'));
      }
    };

    const onError = () => {
      reject(new Error('Could not load the document editor.'));
    };

    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });

    if (!existing) {
      script.id = 'omniedit-api-script';
      script.src = OMNIEDIT_API;
      script.async = true;
      document.head.appendChild(script);
    } else if (window.DocsAPI?.DocEditor) {
      resolve();
    }
  });
}

export default function PresentPage() {
  const [file, setFile] = useState({
    path: '',
    name: '',
    meetingId: '',
    participantKey: '',
  });

  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [embedded, setEmbedded] = useState(false);
  const [isHost, setIsHost] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [renderMode, setRenderMode] = useState<
    'office' | 'fallback' | 'media' | 'image' | 'html' | ''
  >('');

  const kind = getPresentationKind(file.name);
  const usesOmniEdit =
    kind === 'office' || kind === 'slides' || kind === 'pdf';

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setEmbedded(query.get('embedded') === '1');

    setFile({
      path: query.get('path') || '',
      name: query.get('name') || '',
      meetingId: query.get('meetingId') || '',
      participantKey: query.get('participantKey') || '',
    });
  }, []);

  useEffect(() => {
    if (!file.path && !file.name && !file.meetingId) return;

    const controller = new AbortController();
    let editor: { destroyEditor?: () => void } | null = null;
    let objectUrl = '';
    let fallbackStarted = false;

    const openPdfFallback = async (token: string) => {
      if (fallbackStarted || controller.signal.aborted) return;
      fallbackStarted = true;
      setLoading(true);
      try {
        const response = await fetch(
          `/api/files/presentation?path=${encodeURIComponent(file.path)}&meetingId=${encodeURIComponent(file.meetingId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
            cache: 'no-store',
          },
        );
        if (!response.ok) await readApiResponse(response, 'The shared file could not be opened');
        if (!response.headers.get('content-type')?.startsWith('application/pdf')) throw new Error('The preview service did not return a PDF.');
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSource(`${objectUrl}#toolbar=0&navpanes=0`);
        setRenderMode('fallback');
      } catch (fallbackError) {
        if (!controller.signal.aborted) {
          setError(fallbackError instanceof Error ? fallbackError.message : 'The file could not be opened.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    const prepare = async () => {
      setLoading(true);
      setError('');
      setSource('');
      setRenderMode('');

      if (
        !file.path ||
        !file.meetingId ||
        !file.participantKey ||
        !getPresentationKind(file.name)
      ) {
        setError('This file cannot be presented.');
        setLoading(false);
        return;
      }

      try {
        const documentAccessToken = localStorage.getItem(
          `melanam:meeting-document-access:${file.meetingId}:${file.participantKey}`,
        );

        if (!documentAccessToken) {
          throw new Error('Your meeting document access has expired. Return to the meeting and try again.');
        }

        if (usesOmniEdit) {
          const isWordDocument = ['doc', 'docx'].includes(sharedFileExtension(file.name));
          try {
            const response = await fetch(
              `/api/omniedit/config?path=${encodeURIComponent(file.path)}&meetingId=${encodeURIComponent(file.meetingId)}`,
              {
                headers: { Authorization: `Bearer ${documentAccessToken}` },
                signal: controller.signal,
                cache: 'no-store',
              },
            );

            const body = await readApiResponse(response, 'Could not prepare this document');
            setIsHost(Boolean(body.isHost));

            await loadOmniEditApi();

            if (controller.signal.aborted) return;

            const mount = document.getElementById('omniedit-editor');

            if (!mount || !window.DocsAPI?.DocEditor) {
              throw new Error('The document editor could not be initialized.');
            }

            editor = new window.DocsAPI.DocEditor(
              'omniedit-editor',
              (isWordDocument || kind === 'pdf' || kind === 'slides') ? {
                ...body.config,
                events: { ...body.config.events, onError: () => void openPdfFallback(documentAccessToken) },
              } : body.config,
            );

            if (!fallbackStarted) {
              setRenderMode('office');
              setLoading(false);
            }
            return;
          } catch (officeError) {
            if (controller.signal.aborted) return;
            if (kind !== 'slides' && kind !== 'pdf' && !isWordDocument) throw officeError;
            await openPdfFallback(documentAccessToken);
            return;
          }
        }

        if (kind === 'image') {
          setSource(getSharedVideoUrl(file.path, window.location.origin));
          setRenderMode('image');
        } else if (kind === 'media' || kind === 'html') {
          setSource(getSharedVideoUrl(file.path, window.location.origin));
          setRenderMode(kind);
        } else {
          throw new Error('This file type is not supported.');
        }

        setLoading(false);
      } catch (prepareError: any) {
        if (!controller.signal.aborted) {
          setError(
            prepareError?.message || 'The file could not be opened.',
          );
          setLoading(false);
        }
      }
    };

    void prepare();

    return () => {
      controller.abort();

      try {
        editor?.destroyEditor?.();
      } catch {
        // The editor may already have been destroyed.
      }

      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    file.path,
    file.name,
    file.meetingId,
    file.participantKey,
    kind,
    usesOmniEdit,
  ]);

  const share = () => {
    try {
      if (!window.opener || window.opener.closed) throw new Error();

      const event = new CustomEvent(JITSI_SCREEN_REQUEST_EVENT, {
        cancelable: true,
        detail: { meetingId: file.meetingId },
      });

      window.opener.dispatchEvent(event);

      setNotice(
        event.defaultPrevented
          ? 'The meeting will request host approval before opening the browser sharing picker.'
          : 'Join the meeting before presenting.',
      );
    } catch {
      setNotice(
        'Keep the meeting tab open. You can also use Share screen in the meeting and select this tab.',
      );
    }
  };

  const upload = async (pickedFile: File) => {
    if (!file.meetingId || !isHost) return;
    setUploading(true);
    try {
      const result = await uploadSharedFile(pickedFile, file.meetingId, () => {});
      if (!embedded) {
        const next = { ...file, path: result.path, name: pickedFile.name };
        const query = new URLSearchParams(window.location.search);
        query.set('path', next.path);
        query.set('name', next.name);
        window.history.replaceState(null, '', `${window.location.pathname}?${query}`);
        setFile(next);
      }
      setNotice(`${pickedFile.name} uploaded. Use Present in Share File to show it to everyone.`);
    } catch (uploadError) {
      setNotice(uploadError instanceof Error ? uploadError.message : 'The file could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <main className="fixed inset-0 flex flex-col bg-zinc-950 text-white">
      {(!embedded || isHost) && <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 p-3">
        <h1 className="min-w-0 truncate text-sm font-medium">
          <span className="mr-2 font-bold text-sky-300">OmniEdit</span>{file.name || 'Presentation'}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
        {isHost && <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-sky-700 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-800">
          <Upload className="h-4 w-4" />{uploading ? 'Uploading…' : 'Upload File'}
          <input type="file" className="sr-only" disabled={uploading} onChange={event => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) void upload(picked); }} />
        </label>}
        {!embedded && (isHost || kind !== 'slides') && <button
          type="button"
          disabled={loading || !!error}
          onClick={share}
          className="rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white disabled:opacity-50"
        >
          Share in meeting
        </button>}
        </div>

        {notice && (
          <p role="status" className="basis-full text-sm text-amber-300">
            {notice}
          </p>
        )}
      </header>}

      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {usesOmniEdit && (
          <div className={`absolute inset-0 ${renderMode === 'fallback' || error ? 'hidden' : ''}`}>
            <div id="omniedit-editor" className="h-full w-full" />
          </div>
        )}

        {loading && (
          <div role="status" aria-label="Preparing document" className="loading-card absolute z-10 grid max-w-[min(28rem,85vw)] gap-3">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="aspect-[4/3] w-full" />
          </div>
        )}

        {!loading && error && (
          <div className="z-10 max-w-xl p-6 text-center text-amber-300">
            <p role="alert">{error}</p>
            {file.path && <a href={`/api/files/download?path=${encodeURIComponent(file.path)}`} className="mt-2 inline-block text-sky-300 underline">Download file</a>}
          </div>
        )}

        {!loading && !error && renderMode === 'image' && (
          // Shared file URLs are served by the app rather than the image optimizer.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={source}
            alt={file.name}
            className="h-full w-full object-contain"
            onError={() => setError('This image could not be opened.')}
          />
        )}

        {!loading &&
          !error &&
          (renderMode === 'media' || renderMode === 'fallback' || renderMode === 'html') && (
            <iframe
              title={file.name}
              src={source}
              sandbox={renderMode === 'html' ? '' : undefined}
              className="h-full w-full border-0 bg-white"
            />
          )}
      </div>
    </main>
  );
}
