import { InferSchemaType, Model, Schema, model, models } from "mongoose";

const StudyMessageSchema = new Schema({
  study: { type: Schema.Types.ObjectId, ref: "Study", required: true },
  author: { type: Schema.Types.ObjectId, ref: "User", required: true },
  content: { type: String, required: true, trim: true, maxlength: 1000 },
}, { timestamps: true, versionKey: false });
StudyMessageSchema.index({ study: 1, createdAt: -1, _id: -1 });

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
export type StudyNoticeRecord = InferSchemaType<typeof StudyNoticeSchema>;
export type StudyAttendanceRecord = InferSchemaType<typeof StudyAttendanceSchema>;

export const StudyMessage = (models.StudyMessage as Model<StudyMessageRecord>) || model<StudyMessageRecord>("StudyMessage", StudyMessageSchema);
export const StudyNotice = (models.StudyNotice as Model<StudyNoticeRecord>) || model<StudyNoticeRecord>("StudyNotice", StudyNoticeSchema);
export const StudyAttendance = (models.StudyAttendance as Model<StudyAttendanceRecord>) || model<StudyAttendanceRecord>("StudyAttendance", StudyAttendanceSchema);
