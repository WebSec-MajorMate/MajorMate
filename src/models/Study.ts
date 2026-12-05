import { InferSchemaType, Model, Schema, model, models } from "mongoose";
import { DEFAULT_STUDY_CATEGORY, STUDY_CATEGORIES } from "@/lib/study-constants";

const StudySchema = new Schema(
  {
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 100 },
    subject: { type: String, required: true, trim: true, maxlength: 60 },
    category: { type: String, enum: STUDY_CATEGORIES, required: true, default: DEFAULT_STUDY_CATEGORY, index: true },
    description: { type: String, required: true, trim: true, minlength: 10, maxlength: 2000 },
    meetingDays: { type: [String], required: true, validate: [(days: string[]) => days.length > 0, "모임 요일을 선택해 주세요."] },
    meetingTime: { type: String, required: true, trim: true, maxlength: 60 },
    meetingType: { type: String, enum: ["ONLINE", "OFFLINE"], required: true },
    maxMembers: { type: Number, required: true, min: 2, max: 20 },
    currentMembers: { type: Number, required: true, default: 1, min: 1 },
    status: { type: String, enum: ["RECRUITING", "CLOSED"], required: true, default: "RECRUITING", index: true },
    // 참여 신청처럼 스터디 문서를 직접 바꾸지 않는 작업이 삭제·수정과 같은 문서에 쓰기를 하도록 만드는 잠금용 카운터.
    // 화면에는 쓰이지 않으며, 값이 없는 기존 문서는 처음 증가할 때 생성된다.
    revision: { type: Number, default: 0 },
  },
  { timestamps: true, versionKey: false },
);

StudySchema.index({ status: 1, createdAt: -1 });

export type StudyRecord = InferSchemaType<typeof StudySchema>;

const Study = (models.Study as Model<StudyRecord>) || model<StudyRecord>("Study", StudySchema);

export default Study;
