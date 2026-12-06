"use server";

import { auth } from "@/auth";
import { revalidatePath } from "next/cache";
import { retryGoogleSync } from "@/lib/google-calendar-sync";
import { deleteSchedule, saveSchedule, ScheduleError } from "@/lib/schedules";
import type { ScheduleActionState, ScheduleFormValues } from "@/lib/schedule-validation";

export async function saveScheduleAction(eventId: string | undefined, _previous: ScheduleActionState, form: FormData): Promise<ScheduleActionState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "로그인 후 이용해 주세요." };
  const values = Object.fromEntries(["studyId", "title", "description", "location", "start", "end"].map((key) => [key, typeof form.get(key) === "string" ? form.get(key) : ""])) as ScheduleFormValues;
  try { await saveSchedule(session.user.id, values, eventId); }
  catch (error) { return { error: error instanceof ScheduleError ? error.message : "일정을 저장하지 못했습니다. 다시 시도해 주세요.", values }; }
  // Source has committed; failed delivery remains retryable.
  try { await retryGoogleSync(session.user.id, values.studyId); } catch {}
  revalidatePath("/calendar");
  return { success: true };
}

export async function deleteScheduleAction(eventId: string, _previous: ScheduleActionState): Promise<ScheduleActionState> {
  void _previous;
  const session = await auth();
  if (!session?.user?.id) return { error: "로그인 후 이용해 주세요." };
  let studyId: string;
  try { studyId = await deleteSchedule(session.user.id, eventId); }
  catch (error) { return { error: error instanceof ScheduleError ? error.message : "일정을 삭제하지 못했습니다. 다시 시도해 주세요." }; }
  try { await retryGoogleSync(session.user.id, studyId); } catch {}
  revalidatePath("/calendar");
  return { success: true };
}
