/* eslint-disable @typescript-eslint/no-require-imports -- Local replica set and mocked Google HTTP only. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
process.env.GOOGLE_CALENDAR_CLIENT_ID = "mock-client";
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "mock-secret";
process.env.GOOGLE_CALENDAR_REDIRECT_URI = "https://majormate.test/api/calendar/google/callback";
process.env.GOOGLE_CALENDAR_TOKEN_KEY = "ab".repeat(32);
const scope = "https://www.googleapis.com/auth/calendar.app.created";
const remote = new Map(), calls = [], jar = new Map();
let failure = false, failToken = false, ambiguousInsert = false, userId, afterPut;
const mockFetch = async (url, init) => {
  calls.push({ url, method: init.method });
  if (url === "https://oauth2.googleapis.com/token" && failToken) return Response.json({ error: "mock token secret" }, { status: 400 });
  if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "mock-access", refresh_token: "mock-refresh", scope });
  if (url.endsWith("/calendar/v3/calendars")) return Response.json({ id: "mock-secondary" });
  assert.ok(url.includes("/calendars/mock-secondary/events"));
  if (failure) return Response.json({ secret: "must never escape" }, { status: 503 });
  const id = url.split("/").pop();
  if (init.method === "DELETE") { remote.delete(id); return new Response(null, { status: 204 }); }
  if (init.method === "POST") {
    const body = JSON.parse(init.body);
    if (remote.has(body.id)) return new Response(null, { status: 409 });
    remote.set(body.id, body);
    if (ambiguousInsert) { ambiguousInsert = false; throw new Error("mock lost response with secret"); }
    return Response.json(body);
  }
  assert.equal(init.method, "PUT");
  if (!remote.has(id)) return new Response(null, { status: 404 });
  remote.set(id, JSON.parse(init.body));
  if (afterPut) { const callback = afterPut; afterPut = null; await callback(); }
  return Response.json({ id });
};
const mocks = {
  fetch: mockFetch,
  "@/lib/mongodb": { connectToDatabase: async () => mongoose },
  "@/lib/auth-config": { isAuthConfigured: () => true },
  "@/auth": { auth: async () => userId ? { user: { id: userId } } : null },
  "next/headers": { cookies: async () => ({ set: (name, value) => jar.set(name, value), get: (name) => jar.has(name) ? { value: jar.get(name) } : undefined }) },
  "next/cache": { revalidatePath: () => {} },
  "next/navigation": { redirect: (url) => { throw new Error(`redirect:${url}`); } },
};
const load = require("./schedule-loader.cjs")(mocks);
const sync = load("src/lib/google-calendar-sync.ts"), api = load("src/lib/google-calendar-api.ts");
const schedules = load("src/lib/schedules.ts");
const actions = load("src/app/actions/schedules.ts");
const route = load("src/app/api/calendar/google/route.ts"), callback = load("src/app/api/calendar/google/callback/route.ts");
const Study = load("src/models/Study.ts").default, Schedule = load("src/models/StudySchedule.ts").default;
const Connection = load("src/models/GoogleCalendarConnection.ts").default, Job = load("src/models/GoogleCalendarJob.ts").default, State = load("src/models/GoogleCalendarState.ts").default;
const owner = String(new mongoose.Types.ObjectId()), other = String(new mongoose.Types.ObjectId());
let replica, studyId, eventId;
const input = () => ({ studyId, title: "team event", description: "original", location: "online", start: "2026-12-07T19:00", end: "2026-12-07T20:00" });
const request = (action, id = studyId, origin = "https://majormate.test") => new Request("https://majormate.test/api/calendar/google", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ action, studyId: id }) });
before(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: "7.0.24", downloadDir: path.join(__dirname, "../node_modules/.cache/mongodb-binaries") }, replSet: { count: 1, ip: "127.0.0.1", storageEngine: "wiredTiger" } });
  await mongoose.connect(replica.getUri("google_sync_test"));
  await Promise.all([Study.init(), Schedule.init(), Connection.init(), Job.init(), State.init()]);
  studyId = String((await Study.create({ owner, title: "team", subject: "test", description: "test description", meetingDays: ["월"], meetingTime: "19:00", meetingType: "ONLINE", maxMembers: 5, currentMembers: 1 }))._id);
});
after(async () => { await mongoose.disconnect(); if (replica) await replica.stop(); });

test("HTTPS-only configuration, encrypted authenticated tokens and narrow scope", async () => {
  const cipher = api.encrypt("refresh-secret", "binding");
  assert.ok(!cipher.includes("refresh-secret")); assert.equal(api.decrypt(cipher, "binding"), "refresh-secret");
  assert.throws(() => api.decrypt(cipher, "other"));
  assert.throws(() => api.decrypt(cipher.slice(1), "binding"));
  const original = process.env.GOOGLE_CALENDAR_REDIRECT_URI;
  process.env.GOOGLE_CALENDAR_REDIRECT_URI = "http://localhost:3000/api/calendar/google/callback";
  assert.equal(api.googleConfig(), null); process.env.GOOGLE_CALENDAR_REDIRECT_URI = original;
});

test("HTTP auth/origin/owner checks; state binds browser, owner, expiry and is single-use", async () => {
  assert.equal((await route.POST(request("connect"))).status, 401);
  userId = other; assert.equal((await route.POST(request("connect"))).status, 400);
  userId = owner; assert.equal((await route.POST(request("connect", studyId, "https://elsewhere.test"))).status, 403);
  const response = await route.POST(request("connect")); assert.equal(response.status, 200);
  const url = new URL((await response.json()).url), state = url.searchParams.get("state");
  assert.equal(url.searchParams.get("scope"), scope); assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(jar.get("__Secure-mm-google-state"), state);
  await assert.rejects(sync.finishGoogleConnect(owner, state, "wrong-browser", "code"));
  await assert.rejects(sync.finishGoogleConnect(other, state, state, "code"));
  const expired = await sync.beginGoogleConnect(owner, studyId);
  await State.updateOne({ digest: api.digest(expired.state) }, { $set: { expiresAt: new Date(0) } });
  await assert.rejects(sync.finishGoogleConnect(owner, expired.state, expired.state, "code"));
  // Snapshot contains schedules created before OAuth completes.
  eventId = await schedules.saveSchedule(owner, input());
  jar.set("__Secure-mm-google-state", state);
  const result = await callback.GET(new Request(`https://majormate.test/api/calendar/google/callback?state=${state}&code=mock`));
  assert.equal(result.status, 303); assert.ok(result.headers.get("Location").includes("google=connected"));
  assert.equal(result.headers.get("Referrer-Policy"), "no-referrer");
  await assert.rejects(sync.finishGoogleConnect(owner, state, state, "code"));
  assert.equal(remote.size, 1);
  assert.equal((await Connection.findOne({ owner }).select("+refreshToken").lean()).refreshToken.includes("mock-refresh"), false);
  assert.equal((await Connection.findOne({ owner }).lean()).refreshToken, undefined);
  const denied = await callback.GET(new Request("https://majormate.test/api/calendar/google/callback?error=access_denied&error_description=provider-secret"));
  assert.ok(denied.headers.get("Location").endsWith("google=failed"));
  assert.ok(!denied.headers.get("Location").includes("provider-secret"));
  await assert.rejects(sync.beginGoogleConnect(owner, studyId));
});

test("create/update use stable event ID; failed source save stays committed; retry is idempotent", async () => {
  userId = owner; failure = true;
  const form = new FormData(); for (const [key, value] of Object.entries({ ...input(), title: "updated" })) form.set(key, value);
  assert.equal((await actions.saveScheduleAction(eventId, {}, form)).success, true);
  assert.equal((await Schedule.findById(eventId)).title, "updated");
  assert.equal((await sync.googleSyncStatus(owner, studyId)).failed, 1);
  failure = false; await sync.retryGoogleSync(owner, studyId); await sync.retryGoogleSync(owner, studyId);
  assert.equal(remote.size, 1); assert.equal(remote.get(api.digest(eventId)).summary, "updated");
  assert.equal(remote.get(api.digest(eventId)).visibility, "default");
  const second = await schedules.saveSchedule(owner, input());
  ambiguousInsert = true; await sync.retryGoogleSync(owner, studyId);
  assert.equal((await sync.googleSyncStatus(owner, studyId)).failed, 1);
  await sync.retryGoogleSync(owner, studyId); assert.equal(remote.size, 2);
  assert.equal((await Job.findOne({ eventId: second })).pending, false);
  for (let i = 0; i < 6; i++) await schedules.saveSchedule(owner, { ...input(), title: `queued ${i}` });
  await sync.retryGoogleSync(owner, studyId);
  assert.equal((await sync.googleSyncStatus(owner, studyId)).pending, 1);
  await sync.retryGoogleSync(owner, studyId);
  const isolated = await Study.create({ owner, title: "not selected", subject: "test", description: "not selected study", meetingDays: ["월"], meetingTime: "19:00", meetingType: "ONLINE", maxMembers: 5 });
  const unrelatedEvent = await schedules.saveSchedule(owner, { ...input(), studyId: String(isolated._id) });
  assert.equal(await Job.countDocuments({ eventId: unrelatedEvent }), 0);
  await assert.rejects(sync.beginGoogleConnect(owner, String(isolated._id)));
});

test("concurrent edit during send cannot acknowledge newer unsent revision", async () => {
  await schedules.saveSchedule(owner, { ...input(), title: "older" }, eventId);
  afterPut = async () => { await schedules.saveSchedule(owner, { ...input(), title: "newer" }, eventId); };
  await sync.retryGoogleSync(owner, studyId);
  assert.equal((await Job.findOne({ eventId })).pending, true);
  await sync.retryGoogleSync(owner, studyId);
  assert.equal(remote.get(api.digest(eventId)).summary, "newer");
  assert.equal((await Job.findOne({ eventId })).pending, false);
  await schedules.saveSchedule(owner, { ...input(), title: "after refresh failure" }, eventId);
  failToken = true;
  await assert.rejects(sync.retryGoogleSync(owner, studyId), (error) => !error.message.includes("mock token secret"));
  assert.equal((await sync.googleSyncStatus(owner, studyId)).failed, 1);
  failToken = false; await sync.retryGoogleSync(owner, studyId);
});

test("failed delete keeps tombstone and can retry after original is gone", async () => {
  failure = true; userId = owner;
  assert.equal((await actions.deleteScheduleAction(eventId, {})).success, true);
  assert.equal(await Schedule.findById(eventId), null);
  assert.equal((await Job.findOne({ eventId })).operation, "DELETE");
  assert.ok(remote.has(api.digest(eventId)));
  failure = false; await sync.retryGoogleSync(owner, studyId);
  assert.ok(!remote.has(api.digest(eventId)));
  assert.equal((await Job.findOne({ eventId })).pending, false);
});

test("nonowner cannot status/retry/disconnect, shared lease prevents overlapping delivery", async () => {
  await assert.rejects(sync.googleSyncStatus(other, studyId));
  await assert.rejects(sync.retryGoogleSync(other, studyId));
  await assert.rejects(sync.disconnectGoogleSync(other, studyId));
  await Connection.updateOne({ owner }, { $set: { lease: "another-worker", leaseUntil: new Date(Date.now() + 60000) } });
  await assert.rejects(sync.retryGoogleSync(owner, studyId)); await assert.rejects(sync.disconnectGoogleSync(owner, studyId));
  await Connection.updateOne({ owner }, { $set: { lease: "", leaseUntil: new Date(0) } });
  const session = await mongoose.startSession();
  await assert.rejects(session.withTransaction(async () => sync.assertGoogleDisconnected(studyId, session)));
  await session.endSession();
  userId = owner;
  await assert.rejects(load("src/app/actions/studies.ts").deleteStudyAction(studyId), /disconnect-required/);
  assert.ok(await Study.exists({ _id: studyId }));
});

test("disconnect removes encrypted credentials/jobs, keeps remote copies; source works without OAuth", async () => {
  const size = remote.size;
  await sync.disconnectGoogleSync(owner, studyId);
  assert.equal(remote.size, size);
  const connection = await Connection.findOne({ owner }).select("+refreshToken").lean();
  assert.equal(connection.refreshToken, ""); assert.equal(connection.status, "DISCONNECTED");
  assert.equal(await Job.countDocuments({ connection: connection._id }), 0);
  const key = process.env.GOOGLE_CALENDAR_TOKEN_KEY; delete process.env.GOOGLE_CALENDAR_TOKEN_KEY;
  const before = calls.length; assert.equal((await route.POST(request("connect"))).status, 503);
  userId = owner;
  const form = new FormData(); for (const [key, value] of Object.entries(input())) form.set(key, value);
  assert.equal((await actions.saveScheduleAction(undefined, {}, form)).success, true);
  const event = await Schedule.findOne({ study: studyId });
  const exportRoute = load("src/app/api/calendar/export/route.ts");
  const exported = await exportRoute.GET(new Request(`https://majormate.test/api/calendar/export?day=2026-12-07&eventId=${event._id}`));
  assert.equal(exported.status, 200); assert.ok((await exported.text()).includes("BEGIN:VEVENT"));
  await schedules.deleteSchedule(owner, String(event._id));
  assert.equal(calls.length, before);
  process.env.GOOGLE_CALENDAR_TOKEN_KEY = key;
});


test("callback rechecks changed ownership and abandoned setup can be disconnected after expiry", async () => {
  const secondStudy = await Study.create({ owner: other, title: "another team", subject: "test", description: "another description", meetingDays: ["월"], meetingTime: "19:00", meetingType: "ONLINE", maxMembers: 5 });
  const id = String(secondStudy._id);
  const pending = await sync.beginGoogleConnect(other, id);
  await Study.updateOne({ _id: id }, { $set: { owner } });
  const before = calls.length;
  await assert.rejects(sync.finishGoogleConnect(other, pending.state, pending.state, "mock"));
  assert.equal(calls.length, before);
  await Study.updateOne({ _id: id }, { $set: { owner: other } });
  await Connection.create({ owner: other, study: id, status: "CONNECTING", leaseUntil: new Date(Date.now() + 120000) });
  await assert.rejects(sync.disconnectGoogleSync(other, id));
  await Connection.updateOne({ owner: other }, { $set: { leaseUntil: new Date(0) } });
  await sync.disconnectGoogleSync(other, id);
  assert.equal((await sync.googleSyncStatus(other, id)).status, "DISCONNECTED");
});
