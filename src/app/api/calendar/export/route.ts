import { auth } from "@/auth";
import { isAuthConfigured } from "@/lib/auth-config";
import { calendarEvents } from "@/lib/schedules";
import { calendarRange, isCalendarDay, seoulDay } from "@/lib/calendar-dates";
import { calendarIcs } from "@/lib/calendar-export";
import { scheduleIdSchema } from "@/lib/schedule-validation";

export async function GET(request: Request) {
  const session = isAuthConfigured() ? await auth() : null;
  if (!session?.user?.id) return new Response(null, { status: 401 });
  const query = new URL(request.url).searchParams;
  const day = query.get("day") ?? seoulDay();
  const view = query.get("view") ?? "month";
  const studyId = query.get("studyId") ?? undefined;
  const eventId = query.get("eventId") ?? undefined;
  if (!isCalendarDay(day) || !["month", "week"].includes(view) || (studyId && !scheduleIdSchema.safeParse(studyId).success) || (eventId && !scheduleIdSchema.safeParse(eventId).success)) return new Response(null, { status: 400 });
  try {
    const range = calendarRange(day, view as "month" | "week");
    const events = await calendarEvents(session.user.id, new Date(`${range.start}T00:00:00+09:00`), new Date(`${range.end}T00:00:00+09:00`), studyId);
    const selected = eventId ? events.filter((event) => event.id === eventId) : events;
    if (eventId && !selected.length) return new Response(null, { status: 404 });
    return new Response(calendarIcs(selected), { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="majormate-schedules.ics"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch { return new Response("일정을 내보내지 못했습니다.", { status: 503, headers: { "Cache-Control": "private, no-store" } }); }
}
