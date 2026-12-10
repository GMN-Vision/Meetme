import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const caption = new Schema({
  type: { type: String, default: 'caption' },
  text: String,
  timestamp: Number,
  speaker: String,
  speakerId: String,
  final: Boolean,
  receivedAt: Number,
}, { _id: false });

const schema = new Schema({
  _id: String,
  items: { type: [caption], default: [] },
  sequence: Number,
  expiresAt: { type: Date, expires: 0 },
});

type MeetingCaptionsData = InferSchemaType<typeof schema>;
const MeetingCaptions: Model<MeetingCaptionsData> = mongoose.models.MeetingCaptions || mongoose.model<MeetingCaptionsData>('MeetingCaptions', schema);
export default MeetingCaptions;
