import { InferSchemaType, Model, Schema, model, models } from "mongoose";

const StudyMessageSchema = new Schema({
  study: { type: Schema.Types.ObjectId, ref: "Study", required: true },
  channel: { type: Schema.Types.ObjectId, ref: "StudyChannel", default: null },
  author: { type: Schema.Types.ObjectId, ref: "User", required: true },
  content: { type: String, default: "", trim: true, maxlength: 1000 },
  attachment: {
    name: { type: String, maxlength: 160 },
    mime: { type: String },
    size: { type: Number, max: 2 * 1024 * 1024 },
    data: { type: Buffer, select: false },
  },
}, { timestamps: true, versionKey: false });
StudyMessageSchema.index({ study: 1, createdAt: -1, _id: -1 });
StudyMessageSchema.index({ study: 1, channel: 1, createdAt: -1, _id: -1 });

const StudyChannelSchema = new Schema({
  study: { type: Schema.Types.ObjectId, ref: "Study", required: true },
  name: { type: String, required: true, trim: true, maxlength: 30 },
  creator: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, versionKey: false });
StudyChannelSchema.index({ study: 1, name: 1 }, { unique: true });

const StudyNoticeSchema = new Schema({
  study: { type: Schema.Types.ObjectId, ref: "Study", required: true },
  author: { type: Schema.Types.ObjectId, ref: "User", required: true },
  content: { type: String, required: true, trim: true, maxlength: 1000 },
}, { timestamps: true, versionKey: false });
StudyNoticeSchema.index({ study: 1, createdAt: -1, _id: -1 });

const StudyAttendanceSchema = new Schema({
  study: { type: Schema.Types.ObjectId, ref: "Study", required: true },
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  lastDay: { type: String, required: true },
  streak: { type: Number, required: true, min: 1 },
}, { timestamps: true, versionKey: false });
StudyAttendanceSchema.index({ study: 1, user: 1 }, { unique: true });

export type StudyMessageRecord = InferSchemaType<typeof StudyMessageSchema>;
export type StudyChannelRecord = InferSchemaType<typeof StudyChannelSchema>;
export type StudyNoticeRecord = InferSchemaType<typeof StudyNoticeSchema>;
export type StudyAttendanceRecord = InferSchemaType<typeof StudyAttendanceSchema>;

export const StudyMessage = (models.StudyMessage as Model<StudyMessageRecord>) || model<StudyMessageRecord>("StudyMessage", StudyMessageSchema);
export const StudyChannel = (models.StudyChannel as Model<StudyChannelRecord>) || model<StudyChannelRecord>("StudyChannel", StudyChannelSchema);
export const StudyNotice = (models.StudyNotice as Model<StudyNoticeRecord>) || model<StudyNoticeRecord>("StudyNotice", StudyNoticeSchema);
export const StudyAttendance = (models.StudyAttendance as Model<StudyAttendanceRecord>) || model<StudyAttendanceRecord>("StudyAttendance", StudyAttendanceSchema);
