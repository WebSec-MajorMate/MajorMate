import "server-only";
import { connectToDatabase } from "@/lib/mongodb";
import Study from "@/models/Study";
import StudyApplication from "@/models/StudyApplication";
import { enqueueGoogleEvent } from "@/lib/google-calendar-sync";
import StudySchedule from "@/models/StudySchedule";
import { scheduleIdSchema, scheduleInputSchema } from "@/lib/schedule-validation";
import type { CalendarEvent, CalendarStudy } from "@/lib/schedule-types";

export class ScheduleError extends Error {}

// userId is supplied by the authenticated server entry point, never a form field.
export async function calendarStudies(userId: string): Promise<CalendarStudy[]> {
  await connectToDatabase();
  const approved = await StudyApplication.find({ applicant: userId, status: "APPROVED" }).select("study").lean();
  const studies = await Study.find({ $or: [{ owner: userId }, { _id: { $in: approved.map((entry) => entry.study) } }] }).select("title owner").sort({ title: 1 }).lean();
  return studies.map((study) => ({ id: String(study._id), title: study.title, canManage: String(study.owner) === userId }));
}

export async function calendarEvents(userId: string, start: Date, end: Date, studyId?: string): Promise<CalendarEvent[]> {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || end.getTime() - start.getTime() > 43 * 86400000) throw new ScheduleError("올바른 조회 기간이 필요합니다.");
  if (studyId !== undefined && !scheduleIdSchema.safeParse(studyId).success) throw new ScheduleError("스터디를 확인해 주세요.");
  const studies = await calendarStudies(userId);
  const allowed = studies.filter((study) => !studyId || study.id === studyId);
  const lookup = new Map(allowed.map((study) => [study.id, study]));
  const events = await StudySchedule.find({ study: { $in: allowed.map((study) => study.id) }, startDate: { $lt: end }, endDate: { $gt: start } }).sort({ startDate: 1, _id: 1 }).limit(501).lean();
  if (events.length > 500) throw new ScheduleError("일정이 많습니다. 스터디나 조회 기간을 좁혀 주세요.");
  return events.map((event) => ({ id: String(event._id), studyId: String(event.study), studyTitle: lookup.get(String(event.study))!.title,
    title: event.title, description: event.description ?? "", location: event.location ?? "", start: event.startDate.toISOString(), end: event.endDate.toISOString(), canManage: lookup.get(String(event.study))!.canManage }));
}

export async function saveSchedule(userId: string, input: unknown, eventId?: string) {
  const parsed = scheduleInputSchema.safeParse(input);
  if (!parsed.success) throw new ScheduleError(parsed.error.issues[0].message);
  if (eventId !== undefined && !scheduleIdSchema.safeParse(eventId).success) throw new ScheduleError("일정을 확인해 주세요.");
  const { studyId, start, end, ...text } = parsed.data;
  await connectToDatabase();
  return StudySchedule.db.transaction(async (session) => {
    // Share the parent study's write lock with deletion/member management. This
    // metadata field is private to scheduling and does not change study content.
    const owned = await Study.findOneAndUpdate({ _id: studyId, owner: userId }, { $inc: { scheduleRevision: 1 } }, { session, strict: false }).select("_id").lean();
    if (!owned) throw new ScheduleError("그룹장만 일정을 관리할 수 있습니다.");
    const values = { ...text, startDate: new Date(`${start}:00+09:00`), endDate: new Date(`${end}:00+09:00`) };
    if (eventId) {
      const result = await StudySchedule.updateOne({ _id: eventId, study: studyId }, { $set: values }, { session, runValidators: true });
      if (!result.matchedCount) throw new ScheduleError("수정할 일정을 찾을 수 없습니다.");
      await enqueueGoogleEvent(studyId, eventId, values, session);
      return eventId;
    }
    const [event] = await StudySchedule.create([{ ...values, study: studyId, creator: userId }], { session });
    await enqueueGoogleEvent(studyId, String(event._id), event, session);
    return String(event._id);
  });
}

export async function deleteSchedule(userId: string, eventId: string) {
  if (!scheduleIdSchema.safeParse(eventId).success) throw new ScheduleError("일정을 확인해 주세요.");
  await connectToDatabase();
  return StudySchedule.db.transaction(async (session) => {
    const event = await StudySchedule.findById(eventId).session(session).select("study").lean();
    if (!event) throw new ScheduleError("일정을 찾을 수 없습니다.");
    const owned = await Study.findOneAndUpdate({ _id: event.study, owner: userId }, { $inc: { scheduleRevision: 1 } }, { session, strict: false }).select("_id").lean();
    if (!owned) throw new ScheduleError("그룹장만 일정을 관리할 수 있습니다.");
    await enqueueGoogleEvent(String(event.study), eventId, null, session);
    await StudySchedule.deleteOne({ _id: eventId, study: event.study }, { session });
    return String(event.study);
  });
}
