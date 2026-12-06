import "server-only";
import { connectToDatabase } from "@/lib/mongodb";
import { seoulDay, shiftDay } from "@/lib/calendar-dates";
import { getStudyViewerRole } from "@/lib/studies";
import { channelNameSchema, hubContentSchema, hubIdSchema, type HubMessage, type HubMessagePage } from "@/lib/study-hub-types";
import Study from "@/models/Study";
import StudyApplication from "@/models/StudyApplication";
import StudySchedule from "@/models/StudySchedule";
import { StudyAttendance, StudyChannel, StudyMessage, StudyNotice } from "@/models/StudyHub";
import User from "@/models/User";
import type { ClientSession } from "mongoose";
import { validateStudyAttachment } from "@/lib/study-attachments";
import { z } from "zod";

export class HubError extends Error {}

function validateIds(studyId: unknown, userId: unknown) {
  if (!hubIdSchema.safeParse(studyId).success || !hubIdSchema.safeParse(userId).success) {
    throw new HubError("스터디 또는 계정을 확인할 수 없습니다.");
  }
}

// 멤버 변경과 삭제도 같은 스터디 문서를 수정하므로 동시에 실행되면 트랜잭션이 재시도된다.
async function withMember<T>(studyId: string, userId: string, ownerOnly: boolean, work: (session: ClientSession) => Promise<T>): Promise<T> {
  validateIds(studyId, userId);
  await connectToDatabase();
  return Study.db.transaction(async (session) => {
    const study = await Study.findOneAndUpdate({ _id: studyId }, { $inc: { revision: 1 } }, { session, returnDocument: "after" }).select("owner").lean();
    if (!study) throw new HubError("존재하지 않는 스터디입니다.");
    const owner = String(study.owner) === userId;
    if (!owner && (ownerOnly || !await StudyApplication.exists({ study: studyId, applicant: userId, status: "APPROVED" }).session(session))) {
      throw new HubError(ownerOnly ? "그룹장만 관리할 수 있습니다." : "승인된 스터디 멤버만 이용할 수 있습니다.");
    }
    return work(session);
  });
}

async function canRead(studyId: string, userId: string) {
  validateIds(studyId, userId);
  const role = await getStudyViewerRole(studyId, userId);
  return role !== "NONE" && Boolean(await User.exists({ _id: userId }));
}

export async function sendHubMessage(studyId: string, userId: string, value: unknown, channelId?: string, file?: unknown) {
  const parsed = z.string().trim().max(1000).safeParse(value);
  if (!parsed.success || (!parsed.data && !file)) throw new HubError("메시지 또는 파일을 입력해 주세요. 메시지는 1000자까지 입력할 수 있습니다.");
  validateIds(studyId, userId);
  if (channelId !== undefined && !hubIdSchema.safeParse(channelId).success) throw new HubError("채널을 확인할 수 없습니다.");
  await connectToDatabase();
  if (!await canRead(studyId, userId)) throw new HubError("승인된 스터디 멤버만 이용할 수 있습니다.");
  let attachment;
  try { attachment = file ? await validateStudyAttachment(file) : undefined; }
  catch (error) { throw new HubError(error instanceof Error ? error.message : "파일을 확인해 주세요."); }
  await StudyMessage.init();
  await withMember(studyId, userId, false, async (session) => {
    if (channelId && !await StudyChannel.exists({ _id: channelId, study: studyId }).session(session)) throw new HubError("채널을 확인할 수 없습니다.");
    await StudyMessage.create([{ study: studyId, channel: channelId ?? null, author: userId, content: parsed.data, ...(attachment ? { attachment } : {}) }], { session });
  });
}

export async function getHubChannels(studyId: string, userId: string) {
  if (!await canRead(studyId, userId)) return null;
  const channels = await StudyChannel.find({ study: studyId }).sort({ createdAt: 1, _id: 1 }).lean();
  return channels.map((channel) => ({ id: String(channel._id), name: channel.name }));
}

export async function createHubChannel(studyId: string, userId: string, value: unknown) {
  const parsed = channelNameSchema.safeParse(value);
  if (!parsed.success) throw new HubError("채널 이름은 1~30자의 글자, 숫자, 공백, 밑줄과 하이픈만 사용할 수 있습니다.");
  validateIds(studyId, userId);
  await connectToDatabase();
  await StudyChannel.init();
  try {
    return await withMember(studyId, userId, true, async (session) => {
      if (!await Study.exists({ _id: studyId, status: "CLOSED" }).session(session)) throw new HubError("모집이 마감된 스터디에서 채널을 만들 수 있습니다.");
      if (await StudyChannel.countDocuments({ study: studyId }).session(session) >= 20) throw new HubError("채널은 최대 20개까지 만들 수 있습니다.");
      const [channel] = await StudyChannel.create([{ study: studyId, name: parsed.data, creator: userId }], { session });
      return String(channel._id);
    });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === 11000) throw new HubError("이미 같은 이름의 채널이 있습니다.");
    throw error;
  }
}

export async function createHubNotice(studyId: string, userId: string, value: unknown) {
  const parsed = hubContentSchema.safeParse(value);
  if (!parsed.success) throw new HubError("공지는 1자 이상 1000자 이하로 입력해 주세요.");
  validateIds(studyId, userId);
  await connectToDatabase();
  await StudyNotice.init();
  await withMember(studyId, userId, true, async (session) => {
    await StudyNotice.create([{ study: studyId, author: userId, content: parsed.data }], { session });
  });
}

export async function deleteHubNotice(studyId: string, userId: string, noticeId: string) {
  if (!hubIdSchema.safeParse(noticeId).success) throw new HubError("공지를 확인할 수 없습니다.");
  await withMember(studyId, userId, true, async (session) => {
    const result = await StudyNotice.deleteOne({ _id: noticeId, study: studyId }, { session });
    if (!result.deletedCount) throw new HubError("이미 삭제되었거나 존재하지 않는 공지입니다.");
  });
}

export async function checkHubAttendance(studyId: string, userId: string) {
  validateIds(studyId, userId);
  await connectToDatabase();
  await StudyAttendance.init();
  return withMember(studyId, userId, false, async (session) => {
    // 날짜는 서버에서만 정한다. 한국 시간으로 하루에 한 번 기록한다.
    const today = seoulDay();
    const existing = await StudyAttendance.findOne({ study: studyId, user: userId }).session(session);
    if (existing?.lastDay === today) return { alreadyChecked: true, streak: existing.streak };
    const streak = existing?.lastDay === shiftDay(today, -1) ? existing.streak + 1 : 1;
    if (existing) {
      existing.lastDay = today;
      existing.streak = streak;
      await existing.save({ session });
    } else {
      await StudyAttendance.create([{ study: studyId, user: userId, lastDay: today, streak }], { session });
    }
    return { alreadyChecked: false, streak };
  });
}

type Author = { _id: { toString(): string }; nickname: string } | null;

export async function getHubMessages(studyId: string, userId: string, cursor?: { direction: "before" | "after"; id: string }, channelId?: string): Promise<HubMessagePage | null> {
  if (!await canRead(studyId, userId)) return null;
  if (channelId !== undefined && (!hubIdSchema.safeParse(channelId).success || !await StudyChannel.exists({ _id: channelId, study: studyId }))) throw new HubError("채널을 확인할 수 없습니다.");
  const channel = channelId ?? null;
  if (cursor && !hubIdSchema.safeParse(cursor.id).success) throw new HubError("대화 위치를 확인할 수 없습니다.");
  let boundary = {};
  if (cursor) {
    const anchor = await StudyMessage.findOne({ _id: cursor.id, study: studyId, channel }).select("createdAt").lean();
    if (!anchor) throw new HubError("대화 위치를 확인할 수 없습니다.");
    const op = cursor.direction === "before" ? "$lt" : "$gt";
    boundary = { $or: [{ createdAt: { [op]: anchor.createdAt } }, { createdAt: anchor.createdAt, _id: { [op]: anchor._id } }] };
  }
  const ascending = cursor?.direction === "after";
  const docs = await StudyMessage.find({ study: studyId, channel, ...boundary }).select("-attachment.data")
    .sort(ascending ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 })
    .limit(51).populate("author", "nickname").lean();
  const hasMore = docs.length > 50;
  const page = docs.slice(0, 50);
  if (!ascending) page.reverse();
  const messages: HubMessage[] = page.map((doc) => {
    const author = doc.author as unknown as Author;
    const attachment = doc.attachment;
    return { id: String(doc._id), authorId: author ? String(author._id) : null, nickname: author?.nickname ?? "알 수 없는 사용자", content: doc.content, createdAt: new Date(doc.createdAt).toISOString(), ...(attachment?.name && attachment.mime && attachment.size ? { attachment: { name: attachment.name, mime: attachment.mime, size: attachment.size } } : {}) };
  });
  return { messages, hasMore };
}

export async function getHubAttachment(studyId: string, userId: string, messageId: string) {
  if (!hubIdSchema.safeParse(messageId).success || !await canRead(studyId, userId)) return null;
  // Mongoose document으로 읽어 BSON Binary를 실제 Buffer로 변환한다.
  const message = await StudyMessage.findOne({ _id: messageId, study: studyId }).select("+attachment.data");
  const attachment = message?.attachment;
  if (!attachment?.data || !attachment.name || !attachment.mime || !attachment.size) return null;
  return { name: attachment.name, mime: attachment.mime, size: attachment.size, data: attachment.data };
}

export async function getHubOverview(studyId: string, userId: string, noticeBefore?: string) {
  if (!await canRead(studyId, userId)) return null;
  if (noticeBefore !== undefined && !hubIdSchema.safeParse(noticeBefore).success) throw new HubError("공지 위치를 확인할 수 없습니다.");
  const anchor = noticeBefore ? await StudyNotice.findOne({ _id: noticeBefore, study: studyId }).select("createdAt").lean() : null;
  const noticeBoundary = anchor ? { $or: [{ createdAt: { $lt: anchor.createdAt } }, { createdAt: anchor.createdAt, _id: { $lt: anchor._id } }] } : noticeBefore ? { _id: null } : {};
  const [notices, schedules, attendance] = await Promise.all([
    StudyNotice.find({ study: studyId, ...noticeBoundary }).sort({ createdAt: -1, _id: -1 }).limit(51).lean(),
    StudySchedule.find({ study: studyId, endDate: { $gte: new Date() } }).sort({ startDate: 1 }).limit(10).lean(),
    StudyAttendance.find({ study: studyId }).select("user lastDay streak").lean(),
  ]);
  const today = seoulDay();
  const yesterday = shiftDay(today, -1);
  return {
    notices: notices.slice(0, 50).map((notice) => ({ id: String(notice._id), content: notice.content, createdAt: new Date(notice.createdAt).toISOString() })),
    nextNoticeBefore: notices.length > 50 ? String(notices[49]._id) : null,
    schedules: schedules.map((schedule) => ({ id: String(schedule._id), title: schedule.title, start: new Date(schedule.startDate).toISOString(), end: new Date(schedule.endDate).toISOString(), location: schedule.location ?? "" })),
    attendance: attendance.map((record) => ({ userId: String(record.user), checkedToday: record.lastDay === today, streak: record.lastDay === today || record.lastDay === yesterday ? record.streak : 0 })),
  };
}
