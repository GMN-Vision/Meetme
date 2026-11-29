export const captionBackendUrl = (
  process.env.CAPTION_BACKEND_URL || process.env.MEETING_AI_CONTROL_URL ||
  `http://localhost:${process.env.MEETING_AI_PORT || 4010}`
).replace(/\/$/, '');
