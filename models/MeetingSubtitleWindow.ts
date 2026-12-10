import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const schema = new Schema({
  _id: String,
  endsAt: Date,
  remainingMs: Number,
  accountedAt: Number,
  revision: Number,
  leases: [{
    _id: false,
    sessionId: { type: String, required: true },
    startedAt: { type: Number, required: true },
    until: { type: Number, required: true },
    paused: Boolean,
  }],
  expiresAt: { type: Date, expires: 0 },
});

type MeetingSubtitleWindowData = InferSchemaType<typeof schema>;
const MeetingSubtitleWindow: Model<MeetingSubtitleWindowData> = mongoose.models.MeetingSubtitleWindow || mongoose.model<MeetingSubtitleWindowData>('MeetingSubtitleWindow', schema);
export default MeetingSubtitleWindow;
