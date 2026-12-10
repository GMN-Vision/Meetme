import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const schema = new Schema({
  _id: String,
  endsAt: { type: Date, required: true },
  expiresAt: { type: Date, expires: 0 },
});

type MeetingSubtitleWindowData = InferSchemaType<typeof schema>;
const MeetingSubtitleWindow: Model<MeetingSubtitleWindowData> = mongoose.models.MeetingSubtitleWindow || mongoose.model<MeetingSubtitleWindowData>('MeetingSubtitleWindow', schema);
export default MeetingSubtitleWindow;
