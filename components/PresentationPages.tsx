'use client';

import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFDocumentLoadingTask } from 'pdfjs-dist';

function usePdf(url: string, token?: string) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    let task: PDFDocumentLoadingTask | undefined;
    setDocument(null);
    setError('');
    void (async () => {
      try {
        const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
        if (disposed) return;
        pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs?v=' + pdf.version;
        task = pdf.getDocument({ url, httpHeaders: token ? { Authorization: 'Bearer ' + token } : undefined, isEvalSupported: false });
        const loaded = await task.promise;
        if (!disposed) setDocument(loaded);
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? 'Could not open the PDF. ' + cause.message : 'Could not open the PDF.');
      }
    })();
    return () => { disposed = true; if (task) void task.destroy().catch(console.warn); };
  }, [url, token, attempt]);
  return { document, error, retry: () => setAttempt(value => value + 1) };
}

function PageCanvas({ document, page, thumbnail = false }: { document: PDFDocumentProxy; page: number; thumbnail?: boolean }) {
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(!thumbnail);

  useEffect(() => {
    if (!thumbnail || !canvas.current) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '300px' });
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [thumbnail]);

  useEffect(() => {
    if (!visible || !canvas.current) return;
    let cancelled = false;
    setError('');
    let renderTask: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    void document.getPage(page).then(pdfPage => {
      if (cancelled || !canvas.current) return;
      const base = pdfPage.getViewport({ scale: 1 });
      const targetWidth = thumbnail ? 128 : Math.min(1400, Math.max(600, canvas.current.parentElement?.clientWidth || 900));
      const viewport = pdfPage.getViewport({ scale: targetWidth / base.width });
      const context = canvas.current.getContext('2d');
      if (!context) throw new Error('Canvas rendering is unavailable in this browser.');
      canvas.current.width = Math.ceil(viewport.width);
      canvas.current.height = Math.ceil(viewport.height);
      renderTask = pdfPage.render({ canvasContext: context, viewport });
      return renderTask.promise;
    }).catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not draw the page.'); });
    return () => { cancelled = true; renderTask?.cancel(); };
  }, [document, page, thumbnail, visible]);

  return <>{error && <span role="alert">Could not display page {page}. {error}</span>}<canvas ref={canvas} aria-label={`Page ${page}`} className={thumbnail ? 'mx-auto max-h-24 max-w-full bg-white object-contain' : 'max-h-full max-w-full bg-white object-contain shadow-xl'} /></>;
}

export default function PresentationPages({ meetingId, path, token, page, isPresenter, onPageChange }: {
  meetingId: string; path: string; token: string; page: number; isPresenter: boolean;
  onPageChange: (page: number) => Promise<void>;
}) {
  const url = '/api/files/presentation?' + new URLSearchParams({ path, meetingId });
  const { document, error: loadError, retry } = usePdf(url, token);
  const [error, setError] = useState('');
  const [changing, setChanging] = useState(false);

  const currentPage = document ? Math.min(Math.max(page || 1, 1), document.numPages) : 1;
  const firstThumbnail = Math.max(1, currentPage - 12);
  const lastThumbnail = document ? Math.min(document.numPages, currentPage + 12) : 0;
  const changePage = async (next: number) => {
    if (!document || changing || !Number.isSafeInteger(next) || next < 1 || next > document.numPages || next === currentPage) return;
    setChanging(true);
    try { await onPageChange(next); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not change pages.'); }
    finally { setChanging(false); }
  };

  return <div className="flex h-full min-h-0 w-full flex-col bg-zinc-950 text-white">
    {isPresenter && document && <div className="flex min-h-12 shrink-0 items-center justify-center gap-3 border-b border-zinc-700 px-2 text-sm">
      <button type="button" onClick={() => void changePage(currentPage - 1)} disabled={changing || currentPage <= 1} className="rounded-lg border border-zinc-600 px-3 py-1.5 disabled:opacity-40">Previous</button>
      {document.numPages > 25 && <input aria-label="Go to page" type="number" min={1} max={document.numPages}
        key={currentPage} defaultValue={currentPage} className="w-16 rounded bg-zinc-800 px-1"
        onKeyDown={event => { if (event.key === 'Enter') void changePage(event.currentTarget.valueAsNumber); }} />}
      <span aria-live="polite">Page {currentPage} of {document.numPages}</span>
      <button type="button" onClick={() => void changePage(currentPage + 1)} disabled={changing || currentPage >= document.numPages} className="rounded-lg border border-zinc-600 px-3 py-1.5 disabled:opacity-40">Next</button>
    </div>}
    {error && <p role="alert" className="p-3 text-sm text-amber-300">{error}</p>}
    {loadError && <p role="alert" className="p-3 text-sm text-amber-300">{loadError} <button onClick={retry} className="underline">Retry</button></p>}
    {!document && !loadError && !error && <p role="status" className="p-4 text-center text-sm">Preparing pages…</p>}
    {document && <div className="flex min-h-0 flex-1">
      {isPresenter && <nav aria-label="Page thumbnails" className="hidden w-40 shrink-0 overflow-y-auto border-r border-zinc-700 p-2 sm:block">
        {Array.from({ length: lastThumbnail - firstThumbnail + 1 }, (_, index) => firstThumbnail + index).map(number =>
          <button key={number} type="button" onClick={() => void changePage(number)} disabled={changing} aria-current={number === currentPage ? 'page' : undefined} className={`mb-2 w-full rounded-lg border p-1 text-xs ${number === currentPage ? 'border-sky-400 bg-sky-950' : 'border-zinc-700 bg-zinc-900'}`}>
            <PageCanvas document={document} page={number} thumbnail />
            <span>Page {number}</span>
          </button>)}
      </nav>}
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden p-2" aria-label={`Presented page ${currentPage}`}>
        <PageCanvas document={document} page={currentPage} />
      </div>
    </div>}
  </div>;
}

export function PdfFilePreview({ url }: { url: string }) {
  const { document, error, retry } = usePdf(url);
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [url]);
  if (error) return <p role="alert" className="p-2 text-xs text-amber-300">{error} <button onClick={retry}>Retry</button></p>;
  if (!document) return <p role="status" className="p-2 text-xs text-zinc-400">Loading PDF pages…</p>;
  const current = Math.min(page, document.numPages);
  return <div className="p-1 text-center text-xs">
    <div className="flex h-56 items-center justify-center"><PageCanvas document={document} page={current} /></div>
    <div className="mt-2 flex items-center justify-center gap-3">
      <button disabled={current <= 1} onClick={() => setPage(current - 1)}>Previous</button>
      <span>Page {current} of {document.numPages}</span>
      <button disabled={current >= document.numPages} onClick={() => setPage(current + 1)}>Next</button>
    </div>
  </div>;
}
