"use server";

import { revalidatePath } from "next/cache";
import { communityActor } from "@/lib/community-policy";
import { checkHubAttendance, createHubChannel, createHubNotice, deleteHubNotice, HubError, sendHubMessage } from "@/lib/study-hub";
import { hubIdSchema, type HubActionState } from "@/lib/study-hub-types";

async function runHubAction(studyId: string, kind: string, limit: number, operation: (userId: string) => Promise<string>): Promise<HubActionState> {
  if (!hubIdSchema.safeParse(studyId).success) return { ok: false, message: "스터디를 확인할 수 없습니다." };
  try {
    const actor = await communityActor(kind, limit);
    const message = await operation(actor.id);
    revalidatePath(`/studies/${studyId}`);
    revalidatePath(`/studies/${studyId}/room`);
    return { ok: true, message };
  } catch (error) {
    if (error instanceof HubError) return { ok: false, message: error.message };
    if (error instanceof Error && ["로그인이 필요합니다.", "계정을 확인할 수 없습니다.", "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.", "요청이 겹쳤습니다. 다시 시도해 주세요."].includes(error.message)) {
      return { ok: false, message: error.message };
    }
    console.error("Study hub action failed", error);
    return { ok: false, message: "처리하지 못했습니다. 잠시 후 다시 시도해 주세요." };
  }
}

export async function sendStudyMessageAction(studyId: string, formData: FormData, channelId?: string) {
  return runHubAction(studyId, "study-message", 30, async (userId) => {
    const file = formData.get("file");
    if (typeof file === "string") throw new HubError("파일을 확인해 주세요.");
    await sendHubMessage(studyId, userId, formData.get("content"), channelId, file ?? undefined);
    return "메시지를 보냈습니다.";
  });
}

export async function createStudyChannelAction(studyId: string, formData: FormData) {
  return runHubAction(studyId, "study-channel", 10, async (userId) => {
    await createHubChannel(studyId, userId, formData.get("name"));
    return "채널을 만들었습니다.";
  });
}

export async function createStudyNoticeAction(studyId: string, formData: FormData) {
  return runHubAction(studyId, "study-notice", 10, async (userId) => {
    await createHubNotice(studyId, userId, formData.get("content"));
    return "공지를 등록했습니다.";
  });
}

export async function deleteStudyNoticeAction(studyId: string, noticeId: string) {
  return runHubAction(studyId, "study-notice-delete", 20, async (userId) => {
    await deleteHubNotice(studyId, userId, noticeId);
    return "공지를 삭제했습니다.";
  });
}

export async function checkStudyAttendanceAction(studyId: string) {
  return runHubAction(studyId, "study-attendance", 20, async (userId) => {
    const result = await checkHubAttendance(studyId, userId);
    return result.alreadyChecked ? `오늘은 이미 출석했어요. 연속 ${result.streak}일째입니다.` : `출석 완료! 연속 ${result.streak}일째입니다.`;
  });
}
