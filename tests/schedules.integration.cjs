/* eslint-disable @typescript-eslint/no-require-imports -- Uses an isolated localhost replica set only. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const load = require("./schedule-loader.cjs")({ "@/lib/mongodb": { connectToDatabase: async () => mongoose } });
const service = load("src/lib/schedules.ts");
const Study = load("src/models/Study.ts").default;
const Application = load("src/models/StudyApplication.ts").default;
const Schedule = load("src/models/StudySchedule.ts").default;
const owner = new mongoose.Types.ObjectId(), member = new mongoose.Types.ObjectId(), pending = new mongoose.Types.ObjectId(), outsider = new mongoose.Types.ObjectId();
let replica, studyId;
const input = () => ({ studyId, title: "schedule test", description: "<script>test</script>", location: "online", start: "2026-12-04T19:00", end: "2026-12-04T20:00" });
before(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: "7.0.24", downloadDir: path.join(__dirname, "../node_modules/.cache/mongodb-binaries") }, replSet: { count: 1, ip: "127.0.0.1", storageEngine: "wiredTiger" } });
  await mongoose.connect(replica.getUri("schedule_test"));
  await Promise.all([Study.init(), Application.init(), Schedule.init()]);
  const study = await Study.create({ owner, title: "study test", subject: "test", description: "test description", meetingDays: ["월"], meetingTime: "19:00", meetingType: "ONLINE", maxMembers: 5, currentMembers: 2 });
  studyId = String(study._id);
  await Application.create([{ study: studyId, applicant: member, message: "member test", status: "APPROVED" }, { study: studyId, applicant: pending, message: "pending test", status: "PENDING" }]);
});
after(async () => { await mongoose.disconnect(); if (replica) await replica.stop(); });

test("owner manages; only owner and approved member can read", async () => {
  const eventId = await service.saveSchedule(String(owner), input());
  const start = new Date("2026-12-01T00:00:00+09:00"), end = new Date("2027-01-01T00:00:00+09:00");
  for (const user of [pending, outsider]) {
    assert.equal((await service.calendarEvents(String(user), start, end)).length, 0);
    await assert.rejects(service.saveSchedule(String(user), input()));
    await assert.rejects(service.saveSchedule(String(user), input(), eventId));
    await assert.rejects(service.deleteSchedule(String(user), eventId));
  }
  assert.equal((await service.calendarEvents(String(member), start, end))[0].canManage, false);
  await assert.rejects(service.saveSchedule(String(member), input(), eventId));
  await service.saveSchedule(String(owner), { ...input(), title: "updated" }, eventId);
  assert.equal((await Schedule.findById(eventId)).title, "updated");
  await service.deleteSchedule(String(owner), eventId);
  assert.equal(await Schedule.findById(eventId), null);
});

test("revoked membership and orphan schedules are excluded", async () => {
  await service.saveSchedule(String(owner), input());
  await Application.updateOne({ study: studyId, applicant: member }, { $set: { status: "REJECTED" } });
  assert.equal((await service.calendarStudies(String(member))).length, 0);
  await Schedule.create({ study: new mongoose.Types.ObjectId(), creator: owner, title: "orphan", startDate: new Date("2026-12-04T10:00Z"), endDate: new Date("2026-12-04T11:00Z") });
  const events = await service.calendarEvents(String(owner), new Date("2026-12-04T00:00Z"), new Date("2026-12-05T00:00Z"));
  assert.ok(events.every((event) => event.studyId === studyId));
});

test("export endpoint checks session, input and event visibility", async () => {
  let userId;
  const route = require("./schedule-loader.cjs")({
    "@/lib/mongodb": { connectToDatabase: async () => mongoose },
    "@/lib/auth-config": { isAuthConfigured: () => true },
    "@/auth": { auth: async () => userId ? { user: { id: userId } } : null },
  })("src/app/api/calendar/export/route.ts");
  assert.equal((await route.GET(new Request("http://localhost/api/calendar/export"))).status, 401);
  userId = String(owner);
  assert.equal((await route.GET(new Request("http://localhost/api/calendar/export?day=2026-02-30"))).status, 400);
  const existing = await Schedule.findOne({ study: studyId }).lean();
  userId = String(outsider);
  assert.equal((await route.GET(new Request(`http://localhost/api/calendar/export?day=2026-12-04&eventId=${existing._id}`))).status, 404);
  userId = String(owner);
  const response = await route.GET(new Request(`http://localhost/api/calendar/export?day=2026-12-04&eventId=${existing._id}`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.ok((await response.text()).includes("BEGIN:VEVENT"));
});

test("concurrent parent deletion cannot leave a newly created orphan schedule", async () => {
  const session = await mongoose.startSession();
  let saving;
  try {
    session.startTransaction();
    await Study.deleteOne({ _id: studyId }, { session });
    await Schedule.deleteMany({ study: studyId }, { session });
    saving = service.saveSchedule(String(owner), input()).then(() => false, () => true);
    await session.commitTransaction();
    assert.equal(await saving, true);
    assert.equal(await Schedule.countDocuments({ study: studyId }), 0);
  } finally { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); }
});
