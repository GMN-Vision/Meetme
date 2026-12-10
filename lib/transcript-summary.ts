import { transcriptLines } from '@/lib/meeting-transcript';

export function summarizeTranscript(entries: unknown) {
  const lines = transcriptLines(entries).sort((a, b) => a.timestamp - b.timestamp);
  if (!lines.length) return null;

  const speakers = [...new Set(lines.map(line => line.speaker))];
  const speakerList = speakers.length <= 4 ? speakers.join(', ') : `${speakers.slice(0, 4).join(', ')} and ${speakers.length - 4} others`;
  const substantive = lines.filter(line => line.text.split(/\s+/).length >= 5);
  const candidates = substantive.length ? substantive : lines;
  const representative = new Set([0, Math.floor(candidates.length / 2), candidates.length - 1]);
  const shorten = (text: string) => text.length > 280 ? `${text.slice(0, 277).trimEnd()}…` : text;
  const excerpt = (line: (typeof lines)[number]) => `${line.speaker}: ${shorten(line.text)}`;
  const decisions = lines.filter(line => /\b(?:we decided|we agreed|the decision is|we approved)\b/i.test(line.text));
  const actions = lines.filter(line => /\b(?:i will|i['’]ll)\s+(?:send|share|review|check|finish|update|schedule|write|prepare|follow up)\b/i.test(line.text));
  const highlights = [...new Set([...representative].map(index => excerpt(candidates[index])))];

  return {
    summary: `${speakerList} contributed to the captured discussion. ${highlights[0]}`,
    keyNotes: highlights.slice(1),
    keyDecisions: [...new Set(decisions.map(excerpt))].slice(0, 5),
    actionItems: actions.slice(0, 5).map(line => ({ item: shorten(line.text), owner: line.speaker })),
    summarySource: 'transcript' as const,
  };
}
