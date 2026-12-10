import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '../../../lib/db';
import Meeting from '../../../models/Meeting';
import MeetingTranscript from '@/models/MeetingTranscript';
import { auth } from '@/lib/auth';
import { mergeTranscriptLines } from '@/lib/meeting-transcript';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await dbConnect();

    const searchParams = req.nextUrl.searchParams;
    const meetingId = searchParams.get('id');

    if (!meetingId) {
      return NextResponse.json(
        { error: 'Meeting ID is required' },
        { status: 400 }
      );
    }

    const meeting = await Meeting.findOne({ meetingId });

    if (!meeting) {
      return NextResponse.json(
        { error: 'Meeting not found' },
        { status: 404 }
      );
    }

    const session = await auth();
    const isHost = session?.user?.email?.toLowerCase() === meeting.hostEmail.toLowerCase();
    const { transcript, speakerLabels, summary, summarySource, summaryGenerationStartedAt, keyNotes, keyDecisions, actionItems, translatedCaptions, ...room } = meeting.toObject();
    const saved = isHost ? await MeetingTranscript.findOne({ meetingId }).select('lines').lean() : null;
    return NextResponse.json(
      {
        success: true,
        meeting: isHost ? { ...room, transcript: mergeTranscriptLines(saved?.lines, transcript), speakerLabels, summary, summarySource, keyNotes, keyDecisions, actionItems, translatedCaptions } : room,
      },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error: any) {
    console.error('Error fetching meeting:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch meeting' },
      { status: 500 }
    );
  }
}
