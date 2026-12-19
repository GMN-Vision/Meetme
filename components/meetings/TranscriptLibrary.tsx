'use client';

import { LoadingRows } from '@/components/ui/skeleton';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlignLeft, Download, FileText, Search, Share2, Sparkles, Users } from 'lucide-react';
import { downloadTranscript, formatTranscriptTimestamp } from '@/lib/transcript-download';

type TranscriptLine = { text: string; timestamp: number; speaker: string; speakerId: string };
type MeetingNotes = {
  summary: string;
  summarySource?: 'transcript' | 'ai' | 'live';
  keyNotes?: string[];
  keyDecisions?: string[];
  actionItems?: Array<{ item?: string; owner?: string }>;
};
type SavedTranscript = {
  meetingId: string;
  title: string;
  lines: TranscriptLine[];
  notes?: MeetingNotes | null;
  completedAt?: string;
  updatedAt: string;
  sharedAt?: string;
  isHost: boolean;
};

const speakerColors = ['bg-sky-400/15 text-sky-200', 'bg-violet-400/15 text-violet-200', 'bg-emerald-400/15 text-emerald-200', 'bg-amber-400/15 text-amber-200'];
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function transcriptDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : '';
}

export function TranscriptLibrary() {
  const [transcripts, setTranscripts] = useState<SavedTranscript[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [view, setView] = useState<'transcript' | 'summary'>('transcript');
  const [query, setQuery] = useState('');
  const [speaker, setSpeaker] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<'share' | 'summary' | ''>('');

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/transcripts', { cache: 'no-store', signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not load transcripts.');
      if (!signal?.aborted) {
        setTranscripts(Array.isArray(body.transcripts) ? body.transcripts : []);
        setLoadError('');
      }
    } catch (failure) {
      if (!signal?.aborted) setLoadError(failure instanceof Error ? failure.message : 'Could not load transcripts.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(controller.signal); }, 15000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [refresh]);

  const selected = transcripts.find(item => item.meetingId === selectedId) || transcripts[0];
  const lines = useMemo(() => [...(selected?.lines || [])].sort((a, b) => a.timestamp - b.timestamp), [selected?.lines]);
  const speakers = useMemo(() => [...new Set(lines.map(line => line.speaker || 'Speaker'))], [lines]);
  const search = query.trim().toLowerCase();
  const matchingLines = lines.filter(line => (!speaker || (line.speaker || 'Speaker') === speaker) && `${line.speaker} ${line.text}`.toLowerCase().includes(search));
  const start = lines.find(line => line.timestamp >= 1e12)?.timestamp;

  const chooseTranscript = (meetingId: string) => {
    setSelectedId(meetingId);
    setView('transcript');
    setQuery('');
    setSpeaker('');
    setNotice('');
    setActionError('');
  };

  const share = async () => {
    if (!selected || pending) return;
    setPending('share');
    setNotice('');
    setActionError('');
    try {
      const response = await fetch('/api/transcripts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'share', meetingId: selected.meetingId }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not share the transcript.');
      if (body.members) {
        setTranscripts(current => current.map(item => item.meetingId === selected.meetingId ? { ...item, sharedAt: new Date().toISOString() } : item));
      }
      setNotice(body.members ? `Shared with ${body.members} meeting participant${body.members === 1 ? '' : 's'}.` : 'There are no other signed-in participants to share with.');
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Could not share the transcript.');
    } finally { setPending(''); }
  };

  const generateSummary = async () => {
    if (!selected || pending) return;
    setPending('summary');
    setActionError('');
    setNotice('');
    try {
      const response = await fetch('/api/ai/save-results', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meetingId: selected.meetingId, generateSummary: true }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not generate an AI summary.');
      setTranscripts(current => current.map(item => item.meetingId === selected.meetingId ? { ...item, notes: body.meeting } : item));
      setNotice('Meeting summary saved.');
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Could not generate an AI summary.');
    } finally { setPending(''); }
  };

  if (loading && !transcripts.length) return <LoadingRows label="Loading transcripts" />;

  return <section aria-label="Meeting transcripts" className="space-y-4">
    {loadError && <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-400/30 p-4 text-sm text-red-200">
      <span>{loadError}</span><button type="button" className="shrink-0 underline" onClick={() => void refresh()}>Try again</button>
    </div>}
    {actionError && <p role="alert" className="rounded-xl border border-red-400/30 p-4 text-sm text-red-200">{actionError}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-400/30 p-4 text-sm text-emerald-200">{notice}</p>}
    {!selected && !loadError && <div className="rounded-2xl border border-dashed border-zinc-700 px-6 py-16 text-center">
      <FileText className="mx-auto mb-4 h-9 w-9 text-zinc-500" />
      <h2 className="text-lg font-semibold text-white">No meeting transcripts yet</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-400">Turn on Subtitles in a meeting. Transcribed speech saves automatically for the host.</p>
    </div>}
    {selected && <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <nav aria-label="Choose a transcript" className="flex gap-2 overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-950/40 p-2 lg:max-h-[72vh] lg:flex-col lg:overflow-y-auto">
        {transcripts.map(item => <button key={item.meetingId} type="button" disabled={Boolean(pending)} aria-current={selected.meetingId === item.meetingId ? 'true' : undefined} onClick={() => chooseTranscript(item.meetingId)} className="flex min-w-52 gap-3 rounded-xl px-3 py-3 text-left workspace-quiet-action aria-[current=true]:bg-[var(--palette-raised)] aria-[current=true]:text-[var(--palette-accent)] lg:min-w-0">
          <FileText aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0"><span className="block truncate text-sm font-semibold">{item.title}</span><span className="mt-1 block text-xs text-zinc-400">{transcriptDate(item.completedAt || item.updatedAt)}</span></span>
        </button>)}
      </nav>

      <article className="min-w-0 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950/40">
        <header className="border-b border-zinc-800 p-5 sm:p-6">
          <p className="mb-2 text-xs font-medium text-sky-200">{!selected.isHost ? 'Shared with you' : !selected.completedAt ? 'Saving live' : selected.sharedAt ? 'Shared with participants' : 'Saved transcript'}</p>
          <h2 className="break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl">{selected.title}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-400">
            <span className="inline-flex items-center gap-1.5"><Users size={14} /> {speakers.length} {speakers.length === 1 ? 'speaker' : 'speakers'}</span>
            <span className="inline-flex items-center gap-1.5"><AlignLeft size={14} /> {lines.length} {lines.length === 1 ? 'entry' : 'entries'}</span>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={() => downloadTranscript(selected.meetingId, lines)} disabled={!lines.length} className="button-secondary !min-h-10 !px-4 !text-xs"><Download size={15} /> Download transcript</button>
            {selected.isHost && <button type="button" onClick={() => void share()} disabled={Boolean(pending) || !selected.completedAt || !lines.length} className="button-secondary !min-h-10 !px-4 !text-xs"><Share2 size={15} /> {pending === 'share' ? 'Sharing…' : selected.sharedAt ? 'Share again' : 'Share with participants'}</button>}
          </div>
          {!selected.completedAt && <p className="mt-3 text-xs text-zinc-400">The host can share the transcript after leaving or ending the meeting.</p>}
        </header>

        {selected.isHost && <div aria-label="Transcript view" role="group" className="flex gap-1 border-b border-zinc-800 px-4 sm:px-6">
          <button type="button" aria-pressed={view === 'transcript'} onClick={() => setView('transcript')} className="border-b-2 border-transparent px-3 py-3 text-sm text-zinc-400 aria-pressed:border-sky-400 aria-pressed:text-white">Transcript</button>
          <button type="button" aria-pressed={view === 'summary'} onClick={() => setView('summary')} className="border-b-2 border-transparent px-3 py-3 text-sm text-zinc-400 aria-pressed:border-sky-400 aria-pressed:text-white">Meeting summary</button>
        </div>}

        {view === 'summary' && selected.isHost ? <Summary notes={selected.notes} completed={Boolean(selected.completedAt)} busy={pending === 'summary'} prepare={generateSummary} /> : <>
          <div className="flex flex-wrap items-center gap-3 border-b border-zinc-800 px-5 py-4 sm:px-6">
            <label className="relative min-w-44 flex-1"><span className="sr-only">Search transcript</span><Search size={16} className="absolute left-3 top-3 text-zinc-400" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a word or speaker" className="w-full rounded-xl py-2.5 pl-10 pr-3 text-sm" /></label>
            <select aria-label="Filter by speaker" value={speaker} onChange={event => setSpeaker(event.target.value)} className="min-h-10 max-w-full rounded-xl px-3 text-sm"><option value="">All speakers</option>{speakers.map(name => <option key={name} value={name}>{name}</option>)}</select>
            {(search || speaker) && <p aria-live="polite" className="w-full text-xs text-zinc-400">{matchingLines.length} of {lines.length} entries</p>}
          </div>
          <div key={selected.meetingId} className="max-h-[65vh] divide-y divide-zinc-800/70 overflow-y-auto px-5 sm:px-6" tabIndex={0} aria-label="Transcript text">
            {matchingLines.map((line, index) => {
              const name = line.speaker || 'Speaker';
              const initials = name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
              const offset = start !== undefined && line.timestamp >= 1e12 ? line.timestamp - start : line.timestamp;
              return <div key={`${line.timestamp}-${index}`} className="flex gap-3 py-4 sm:gap-4">
                <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold ${speakerColors[speakers.indexOf(name) % speakerColors.length]}`}>{initials}</span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2"><strong className="text-sm font-semibold text-zinc-100">{name}</strong><time className="rounded-md bg-zinc-900 px-2 py-0.5 font-mono text-xs text-zinc-400" title={formatTranscriptTimestamp(line.timestamp)}>{formatTranscriptTimestamp(offset)}</time></div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-7 text-zinc-300"><HighlightedText text={line.text} query={search} /></p>
                </div>
              </div>;
            })}
            {!matchingLines.length && <p className="py-6 text-sm text-zinc-400">{search || speaker ? 'No matching transcript entries.' : 'Waiting for transcribed speech.'}</p>}
          </div>
        </>}
      </article>
    </div>}
  </section>;
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.split(new RegExp(`(${escaped})`, 'gi')).map((part, index) => index % 2
    ? <mark key={index} className="rounded bg-sky-300/20 px-0.5 text-sky-100">{part}</mark> : part);
}

function Summary({ notes, completed, busy, prepare }: { notes?: MeetingNotes | null; completed: boolean; busy: boolean; prepare: () => void }) {
  return <section aria-label="Meeting summary" className="space-y-5 p-5 sm:p-6">
    {notes ? <>
      <p className="text-sm leading-7 text-zinc-200">{notes.summary}</p>
      <NotesList title={notes.summarySource === 'transcript' ? 'Transcript highlights' : 'Key takeaways'} items={notes.keyNotes} />
      <NotesList title={notes.summarySource === 'transcript' ? 'Decisions mentioned' : 'Decisions'} items={notes.keyDecisions} />
      <NotesList title="Action items" items={notes.actionItems?.filter(action => action.item).map(action => action.owner ? `${action.item} (${action.owner})` : action.item!)} />
    </> : <p className="text-sm text-zinc-400">{completed ? 'A meeting summary is available when there is saved speech to summarize.' : 'The meeting summary will appear here after the host leaves or ends the meeting.'}</p>}
    {completed && notes?.summarySource !== 'ai' && <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={busy} onClick={prepare} className="button-secondary !min-h-10 !px-4 !text-xs"><Sparkles size={15} /> {busy ? 'Generating summary…' : 'Generate AI summary'}</button>
      <span className="text-xs text-zinc-400">Included on Pro and above. Uses 5 credits where applicable.</span>
    </div>}
  </section>;
}

function NotesList({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
    <h3 className="text-sm font-semibold text-white">{title}</h3>
    <ul className="mt-2 list-disc space-y-2 pl-4 text-sm leading-6 text-zinc-300">{items.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
  </div>;
}
