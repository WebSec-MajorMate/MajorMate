import type { CalendarEvent } from "@/lib/schedule-types";

const utcStamp = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
export function googleCalendarLink(event: CalendarEvent) {
  const url = new URL("https://calendar.google.com/calendar/r/eventedit");
  url.search = new URLSearchParams({ action: "TEMPLATE", text: `[${event.studyTitle}] ${event.title}`,
    dates: `${utcStamp(event.start)}/${utcStamp(event.end)}`, stz: "Asia/Seoul", etz: "Asia/Seoul",
    details: event.description, location: event.location }).toString();
  return url.toString();
}

const escapeText = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
function fold(line: string) {
  const encoder = new TextEncoder();
  const result: string[] = [];
  let current = "";
  let bytes = 0;
  for (const character of line) {
    const length = encoder.encode(character).length;
    if (bytes + length > 75) { result.push(current); current = " "; bytes = 1; }
    current += character; bytes += length;
  }
  result.push(current);
  return result.join("\r\n");
}
export function calendarIcs(events: CalendarEvent[], now = new Date()) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MajorMate//Study Calendar//KO", "CALSCALE:GREGORIAN"];
  for (const event of events) lines.push("BEGIN:VEVENT", `UID:${event.id}@majormate`, `DTSTAMP:${utcStamp(now.toISOString())}`,
    `DTSTART:${utcStamp(event.start)}`, `DTEND:${utcStamp(event.end)}`, `SUMMARY:${escapeText(`[${event.studyTitle}] ${event.title}`)}`,
    `DESCRIPTION:${escapeText(event.description)}`, `LOCATION:${escapeText(event.location)}`, "END:VEVENT");
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
