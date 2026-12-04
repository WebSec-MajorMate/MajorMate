/* eslint-disable @typescript-eslint/no-require-imports -- Isolated TypeScript module checks. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./schedule-loader.cjs")();
const { scheduleInputSchema } = load("src/lib/schedule-validation.ts");
const dates = load("src/lib/calendar-dates.ts");
const exporting = load("src/lib/calendar-export.ts");
const valid = { studyId: "111111111111111111111111", title: "meeting", description: "", location: "", start: "2026-12-04T19:00", end: "2026-12-04T20:00" };

test("schedule rejects injection, invalid dates, reverse intervals and long spans", () => {
  assert.equal(scheduleInputSchema.safeParse(valid).success, true);
  for (const input of [{ ...valid, studyId: { $ne: null } }, { ...valid, start: "2026-02-30T19:00" }, { ...valid, end: valid.start }, { ...valid, end: "2027-02-04T20:00" }, { ...valid, creator: valid.studyId }]) assert.equal(scheduleInputSchema.safeParse(input).success, false);
});
test("calendar ranges handle month/year rollover and Seoul midnight", () => {
  const month = dates.calendarRange("2026-12-04", "month");
  assert.equal(month.days.length, 42);
  assert.equal(month.next, "2027-01-01");
  const week = dates.calendarRange("2027-01-01", "week");
  assert.equal(week.start, "2026-12-27");
  assert.equal(dates.seoulDay(new Date("2026-12-04T15:00:00Z")), "2026-12-05");
  assert.equal(dates.isCalendarDay("2026-02-30"), false);
});
test("schedule actions reject missing sessions before performing writes", async () => {
  let writes = 0;
  const actions = require("./schedule-loader.cjs")({
    "@/auth": { auth: async () => null },
    "next/cache": { revalidatePath: () => {} },
    "@/lib/schedules": { saveSchedule: async () => { writes++; }, deleteSchedule: async () => { writes++; }, ScheduleError: class extends Error {} },
  })("src/app/actions/schedules.ts");
  assert.ok((await actions.saveScheduleAction(undefined, {}, new FormData())).error);
  assert.ok((await actions.deleteScheduleAction(valid.studyId, {})).error);
  assert.equal(writes, 0);
});
test("Google link encodes plain text and UTC dates; ICS prevents property injection", () => {
  const event = { id: "111111111111111111111111", studyId: valid.studyId, studyTitle: "study", title: "test & = ?", description: "line1\r\nBEGIN:VEVENT\n" + "한글".repeat(80), location: "room;name,", start: "2026-12-04T10:00:00Z", end: "2026-12-04T11:00:00Z", canManage: true };
  const link = new URL(exporting.googleCalendarLink(event));
  assert.equal(link.origin, "https://calendar.google.com");
  assert.equal(link.searchParams.get("dates"), "20261204T100000Z/20261204T110000Z");
  const text = exporting.calendarIcs([event]);
  assert.equal(text.match(/^BEGIN:VEVENT$/gm).length, 1);
  for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line, "utf8") <= 75);
  const ICAL = require("ical.js");
  const parsed = new ICAL.Component(ICAL.parse(text)).getAllSubcomponents("vevent");
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].getFirstPropertyValue("description"), event.description.replace(/\r\n/g, "\n"));
});
