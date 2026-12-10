import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth-options';
import dbConnect from '@/lib/db';
import Meeting from '@/models/Meeting';
import MeetingMember from '@/models/MeetingMember';
import MeetingTranscript from '@/models/MeetingTranscript';
import { checkpointTranscript, mergeTranscriptLines } from '@/lib/meeting-transcript';
import { summarizeTranscript } from '@/lib/transcript-summary';

export const dynamic = 'force-dynamic';

export async function GET() {
  const email = (await getServerSession(authOptions))?.user?.email?.toLowerCase();
  if (!email) return NextResponse.json({ error: 'Sign in to view transcripts.' }, { status: 401 });
  try {
    await dbConnect();
    const saved = await MeetingTranscript.find({ $or: [{ hostEmail: email }, { sharedWith: email, completedAt: { $ne: null } }] }).sort({ updatedAt: -1 }).lean();
    const hostedIds = saved.filter(item => item.hostEmail.toLowerCase() === email).map(item => item.meetingId);
    const [legacy, hosted] = await Promise.all([
      Meeting.find({ hostEmail: email, 'transcript.0': { $exists: true }, meetingId: { $nin: hostedIds } }).select('meetingId title hostEmail transcript endedAt activeSessionEndsAt updatedAt summary summarySource keyNotes keyDecisions actionItems').lean(),
      hostedIds.length ? Meeting.find({ hostEmail: email, meetingId: { $in: hostedIds } }).select('meetingId title transcript endedAt activeSessionEndsAt summary summarySource keyNotes keyDecisions actionItems').lean() : [],
    ]);
    const meetings = new Map([...hosted, ...legacy].map(item => [item.meetingId, item]));
    const transcripts = [...saved, ...legacy.map(item => ({ ...item, lines: item.transcript, completedAt: item.endedAt, sharedAt: undefined }))]
      .sort((a, b) => Number(new Date(b.updatedAt)) - Number(new Date(a.updatedAt)));
    return NextResponse.json({ transcripts: transcripts.map(item => {
      const isHost = item.hostEmail.toLowerCase() === email;
      const meeting = isHost ? meetings.get(item.meetingId) : undefined;
      const completedAt = item.completedAt || meetingCompletionTime(meeting);
      const lines = mergeTranscriptLines(item.lines, meeting?.transcript);
      const notes = meeting?.summary && (meeting.summarySource !== 'live' || !completedAt) ? {
        summary: meeting.summary, summarySource: meeting.summarySource, keyNotes: meeting.keyNotes,
        keyDecisions: meeting.keyDecisions, actionItems: meeting.actionItems,
      } : isHost && completedAt && meeting?.summarySource !== 'deleted' ? summarizeTranscript(lines) : null;
      return {
        meetingId: item.meetingId, title: meeting?.title || item.title, lines,
        completedAt, updatedAt: item.updatedAt, sharedAt: item.sharedAt, isHost, notes,
      };
    }) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not load transcripts. Please try again.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const email = (await getServerSession(authOptions))?.user?.email?.toLowerCase();
  if (!email) return NextResponse.json({ error: 'Sign in to manage transcripts.' }, { status: 401 });
  try {
    const { meetingId, action, lines } = await request.json();
    if (typeof meetingId !== 'string' || !['complete', 'checkpoint', 'share'].includes(action)) return NextResponse.json({ error: 'Invalid transcript request.' }, { status: 400 });
    await dbConnect();
    const meeting = await Meeting.findOne({ meetingId });
    if (!meeting || meeting.hostEmail.toLowerCase() !== email) return NextResponse.json({ error: 'Only the host can manage this transcript.' }, { status: 403 });
    if (action === 'checkpoint') {
      await checkpointTranscript(meeting, lines);
      return NextResponse.json({ success: true });
    }
    if (action === 'complete') {
      await checkpointTranscript(meeting, [...(meeting.transcript || []), ...(Array.isArray(lines) ? lines : [])], true);
      const saved = await MeetingTranscript.findOne({ meetingId }).select('lines').lean();
      const notes = saved?.lines.length ? summarizeTranscript(saved.lines) : null;
      if (notes) await Meeting.updateOne({ meetingId, summarySource: { $ne: 'deleted' }, $or: [{ summary: '' }, { summary: null }, { summarySource: 'live' }] }, { $set: notes });
      return NextResponse.json({ success: true });
    }
    let transcript = await MeetingTranscript.findOne({ meetingId });
    if (!transcript?.completedAt && meetingCompletionTime(meeting)) {
      await checkpointTranscript(meeting, meeting.transcript, true);
      transcript = await MeetingTranscript.findOne({ meetingId });
    }
    if (!transcript?.completedAt || !transcript.lines.length) return NextResponse.json({ error: 'The transcript can be shared after the host leaves or ends the meeting.' }, { status: 409 });
    const members = await MeetingMember.find({ meetingId }).select('userEmail').lean();
    const sharedWith = [...new Set(members.map(member => member.userEmail.toLowerCase()).filter(member => member !== email))];
    await MeetingTranscript.updateOne({ meetingId, hostEmail: email, completedAt: { $ne: null } }, { $set: { sharedAt: new Date(), sharedWith } });
    return NextResponse.json({ success: true, members: sharedWith.length });
  } catch {
    return NextResponse.json({ error: 'Could not save the transcript. Please try again.' }, { status: 500 });
  }
}

function meetingCompletionTime(meeting?: { endedAt?: Date | null; activeSessionEndsAt?: Date | null }) {
  if (meeting?.endedAt) return meeting.endedAt;
  const cutoff = meeting?.activeSessionEndsAt;
  return cutoff && new Date(cutoff).getTime() <= Date.now() ? cutoff : undefined;
}
