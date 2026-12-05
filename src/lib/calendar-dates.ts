const DAY = 86400000;
export function seoulDay(date = new Date()) {
  return new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 10);
}
export function shiftDay(day: string, amount: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY).toISOString().slice(0, 10);
}
export function calendarRange(day: string, view: "month" | "week") {
  const date = new Date(`${day}T00:00:00Z`);
  const first = view === "month" ? `${day.slice(0, 7)}-01` : day;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  const start = shiftDay(first, -weekday);
  const days = view === "week" ? 7 : 42;
  return { start, end: shiftDay(start, days), days: Array.from({ length: days }, (_, index) => shiftDay(start, index)),
    previous: view === "week" ? shiftDay(day, -7) : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)).toISOString().slice(0, 10),
    next: view === "week" ? shiftDay(day, 7) : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().slice(0, 10) };
}
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function localDateTime(iso: string) {
  return new Date(new Date(iso).getTime() + 9 * 3600000).toISOString().slice(0, 16);
}
