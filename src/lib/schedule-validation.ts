import { z } from "zod";

export const scheduleIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).refine((value) => {
  const date = new Date(`${value}:00+09:00`);
  return Number.isFinite(date.getTime()) && new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 16) === value;
}, "올바른 날짜와 시간을 입력해 주세요.");
export const scheduleInputSchema = z.strictObject({
  studyId: scheduleIdSchema,
  title: z.string().trim().min(1, "일정 제목을 입력해 주세요.").max(100),
  description: z.string().trim().max(1000),
  location: z.string().trim().max(200),
  start: localTime,
  end: localTime,
}).refine((value) => value.end > value.start, { path: ["end"], message: "종료 시간은 시작 시간 이후여야 합니다." })
  .refine((value) => Date.parse(`${value.end}+09:00`) - Date.parse(`${value.start}+09:00`) <= 31 * 86400000, { path: ["end"], message: "일정은 최대 31일까지 등록할 수 있습니다." });

export type ScheduleFormValues = z.input<typeof scheduleInputSchema>;
export type ScheduleActionState = { error?: string; success?: boolean; values?: ScheduleFormValues };
