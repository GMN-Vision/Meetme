import { createHash } from 'node:crypto';
import { FREE_SUBTITLE_MINUTES } from '@/lib/billing-plans';
import dbConnect from '@/lib/db';
import MeetingSubtitleWindow from '@/models/MeetingSubtitleWindow';

const SUBTITLE_LEASE_MS = 45_000;
const CAPTION_FLUSH_MS = 20_000;
const FREE_SUBTITLE_MS = FREE_SUBTITLE_MINUTES * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

type Action = 'start' | 'renew' | 'pause' | 'publish';
type Lease = { sessionId: string; startedAt: number; until: number; paused?: boolean };

export function isSubtitleSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}

export async function updateSubtitleUsage(meetingId: string, email: string, sessionId: string, action: Action, roomCutoff?: Date | null, capture?: { start: number; end: number }) {
  await dbConnect();
  const _id = createHash('sha256').update(JSON.stringify([meetingId, email])).digest('hex');

  for (let attempt = 0; attempt < 8; attempt++) {
    const saved = await MeetingSubtitleWindow.findById(_id).lean();
    const now = Math.max(Date.now(), saved?.accountedAt ?? 0);
    if (!saved && action !== 'start') return { active: false, remainingMs: FREE_SUBTITLE_MS };

    const leases: Lease[] = saved?.leases ?? [];
    const lastLeaseEnd = leases.reduce((end, lease) => Math.max(end, lease.until), 0);
    // Overlapping tabs spend the same shared allowance at one second per second.
    const elapsed = Math.max(0, Math.min(now, lastLeaseEnd) - (saved?.accountedAt ?? now));
    const legacyRemaining = saved?.endsAt ? saved.endsAt.getTime() - now : FREE_SUBTITLE_MS;
    const remainingMs = Math.max(0, (saved?.remainingMs ?? legacyRemaining) - elapsed);
    const session = leases.find(lease => lease.sessionId === sessionId);
    const current = session && !session.paused && session.until > now ? session : undefined;
    if (action === 'publish') {
      // Allow queued captures from before an explicit pause to finish. Streaming
      // token requests have no capture range and always require a live lease.
      const queued = session?.paused && now - session.until < CAPTION_FLUSH_MS && capture &&
        capture.start >= session.startedAt && capture.end <= session.until && capture.start <= capture.end;
      return { active: Boolean(current || queued) && remainingMs > 0, remainingMs };
    }
    if ((action === 'renew' || action === 'pause') && !current) {
      return { active: false, remainingMs };
    }
    if (!remainingMs) return { active: false, remainingMs };

    const nextLeases = leases.filter(lease => lease.until + (lease.paused ? CAPTION_FLUSH_MS : 0) > now && lease.sessionId !== sessionId);
    nextLeases.push({ sessionId, startedAt: current?.startedAt ?? now, until: action === 'pause' ? now : now + SUBTITLE_LEASE_MS, paused: action === 'pause' });
    const state = {
      remainingMs, accountedAt: now, leases: nextLeases,
      revision: (saved?.revision ?? 0) + 1,
      ...(roomCutoff && { expiresAt: new Date(new Date(roomCutoff).getTime() + DAY_MS) }),
    };
    if (!saved) {
      try {
        const result = await MeetingSubtitleWindow.updateOne({ _id }, { $setOnInsert: state }, { upsert: true });
        if (result.upsertedCount) return { active: true, remainingMs };
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
      continue;
    }

    const result = await MeetingSubtitleWindow.updateOne(
      { _id, revision: saved.revision ?? { $exists: false } },
      { $set: state },
    );
    if (result.modifiedCount) return { active: action !== 'pause', remainingMs };
  }

  throw new Error('Subtitle usage changed concurrently. Retry the request.');
}
