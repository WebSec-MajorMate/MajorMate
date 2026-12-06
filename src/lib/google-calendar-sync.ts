import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import Study from "@/models/Study";
import Schedule from "@/models/StudySchedule";
import Connection from "@/models/GoogleCalendarConnection";
import Job from "@/models/GoogleCalendarJob";
import State from "@/models/GoogleCalendarState";
import { scheduleIdSchema } from "@/lib/schedule-validation";
import { googleConfig, GOOGLE_SCOPE, digest, encrypt, decrypt, tokenRequest, createCalendar, sendEvent, GoogleSyncError } from "@/lib/google-calendar-api";

async function owned(userId: string, studyId: string) {
  if (!scheduleIdSchema.safeParse(studyId).success || !scheduleIdSchema.safeParse(userId).success) throw new GoogleSyncError();
  await connectToDatabase();
  const study = await Study.findOne({ _id: studyId, owner: userId }).lean();
  if (!study) throw new GoogleSyncError();
  return study;
}
export async function beginGoogleConnect(userId: string, studyId: string) {
  const config = googleConfig(); if (!config) throw new GoogleSyncError();
  await owned(userId, studyId);
  // One selected study per owner; no automatic connection of all owned studies.
  if (await Connection.exists({ owner: userId, status: { $in: ["ACTIVE", "CONNECTING"] } })) throw new GoogleSyncError();
  const state = randomBytes(32).toString("base64url"), verifier = randomBytes(32).toString("base64url");
  await State.create({ digest: digest(state), owner: userId, study: studyId, verifier: encrypt(verifier, `state:${userId}`), expiresAt: new Date(Date.now() + 600000) });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code", scope: GOOGLE_SCOPE,
    access_type: "offline", prompt: "consent", state, code_challenge: Buffer.from(digest(verifier), "hex").toString("base64url"), code_challenge_method: "S256" }).toString();
  return { state, url: url.toString() };
}
export async function finishGoogleConnect(userId: string, state: string, cookieState: string, code: string) {
  const config = googleConfig();
  if (!config || !state || state !== cookieState || state.length > 100 || !code || code.length > 4096) throw new GoogleSyncError();
  await connectToDatabase();
  const pending = await State.findOneAndDelete({ digest: digest(state), owner: userId, expiresAt: { $gt: new Date() } }).select("+verifier").lean();
  if (!pending) throw new GoogleSyncError();
  const studyId = String(pending.study);
  const study = await owned(userId, studyId);
  const connectionId = await Connection.db.transaction(async (session: ClientSession) => {
    const parent = await Study.findOneAndUpdate({ _id: studyId, owner: userId }, { $inc: { scheduleRevision: 1 } }, { session, strict: false });
    if (!parent) throw new GoogleSyncError();
    const existing = await Connection.findOne({ owner: userId }).session(session).lean();
    if (existing && ["ACTIVE", "CONNECTING"].includes(existing.status)) throw new GoogleSyncError();
    if (existing) { await Job.deleteMany({ connection: existing._id }, { session }); await Connection.deleteOne({ _id: existing._id }, { session }); }
    const [created] = await Connection.create([{ owner: userId, study: studyId, status: "CONNECTING", leaseUntil: new Date(Date.now() + 120000) }], { session });
    return String(created._id);
  });
  try {
    const token = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: decrypt(pending.verifier, `state:${userId}`) });
    if (!token.refresh_token || !token.scope?.split(" ").includes(GOOGLE_SCOPE)) throw new GoogleSyncError();
    const calendarId = await createCalendar(token.access_token, study.title);
    // Parent lock + initial snapshot ensure writes during OAuth are not lost.
    await Connection.db.transaction(async (session: ClientSession) => {
      const parent = await Study.findOneAndUpdate({ _id: studyId, owner: userId }, { $inc: { scheduleRevision: 1 } }, { session, strict: false });
      if (!parent) throw new GoogleSyncError();
      const activated = await Connection.updateOne({ _id: connectionId, status: "CONNECTING", leaseUntil: { $gt: new Date() } }, { $set: { status: "ACTIVE", calendarId, refreshToken: encrypt(token.refresh_token!, connectionId), leaseUntil: new Date(0) } }, { session });
      if (!activated.modifiedCount) throw new GoogleSyncError();
      const events = await Schedule.find({ study: studyId }).session(session).lean();
      for (const event of events) await enqueueGoogleEvent(studyId, String(event._id), event, session);
    });
    return studyId;
  } catch { await Connection.updateOne({ _id: connectionId, status: "CONNECTING" }, { $set: { status: "FAILED", refreshToken: "", leaseUntil: new Date(0) } }); throw new GoogleSyncError(); }
}

type EventSnapshot = { title: string; description?: string | null; location?: string | null; startDate: Date; endDate: Date };
// Called in the same transaction as the source write. Deletion tombstones survive source deletion.
export async function enqueueGoogleEvent(studyId: string, eventId: string, event: EventSnapshot | null, session: ClientSession) {
  const connection = await Connection.findOne({ study: studyId, status: "ACTIVE" }).session(session).select("_id").lean();
  if (!connection) return;
  const payload = event ? { summary: event.title, description: event.description ?? "", location: event.location ?? "", visibility: "default",
    start: { dateTime: event.startDate.toISOString(), timeZone: "Asia/Seoul" }, end: { dateTime: event.endDate.toISOString(), timeZone: "Asia/Seoul" } } : null;
  await Job.updateOne({ connection: connection._id, eventId }, { $set: { operation: event ? "UPSERT" : "DELETE", payload, pending: true, failed: false }, $inc: { revision: 1 } }, { session, upsert: true });
}
export async function googleSyncStatus(userId: string, studyId: string) {
  await owned(userId, studyId);
  const connection = await Connection.findOne({ owner: userId, study: studyId }).lean();
  if (!connection) return { status: "DISCONNECTED", pending: 0, failed: 0 };
  return { status: connection.status as string, pending: await Job.countDocuments({ connection: connection._id, pending: true }), failed: await Job.countDocuments({ connection: connection._id, pending: true, failed: true }) };
}
export async function retryGoogleSync(userId: string, studyId: string) {
  if (!googleConfig()) throw new GoogleSyncError();
  await owned(userId, studyId);
  const lease = randomUUID();
  const connection = await Connection.findOneAndUpdate({ owner: userId, study: studyId, status: "ACTIVE", leaseUntil: { $lte: new Date() } },
    { $set: { lease, leaseUntil: new Date(Date.now() + 60000) } }, { returnDocument: "after" }).select("+refreshToken").lean();
  if (!connection) throw new GoogleSyncError();
  try {
    const jobs = await Job.find({ connection: connection._id, pending: true }).sort({ updatedAt: 1 }).limit(5).lean();
    if (!jobs.length) return;
    let accessToken: string;
    try { accessToken = (await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(connection.refreshToken, String(connection._id)) })).access_token; }
    catch { await Job.updateMany({ connection: connection._id, pending: true }, { $set: { failed: true } }); throw new GoogleSyncError(); }
    for (const job of jobs) {
      // Bounded calls per job + renewed shared lease prevent concurrent workers from reversing writes.
      const renewed = await Connection.updateOne({ _id: connection._id, lease, status: "ACTIVE", leaseUntil: { $gt: new Date() } }, { $set: { leaseUntil: new Date(Date.now() + 60000) } });
      if (!renewed.matchedCount) throw new GoogleSyncError();
      await owned(userId, studyId);
      try {
        await sendEvent(accessToken, connection.calendarId, digest(job.eventId), job.operation, job.payload);
        await Job.updateOne({ _id: job._id, revision: job.revision }, { $set: { pending: false, failed: false } });
      } catch { await Job.updateOne({ _id: job._id, revision: job.revision }, { $set: { failed: true } }); }
    }
  } finally { await Connection.updateOne({ _id: connection._id, lease }, { $set: { lease: "", leaseUntil: new Date(0) } }); }
}
export async function disconnectGoogleSync(userId: string, studyId: string) {
  await owned(userId, studyId);
  await Connection.db.transaction(async (session: ClientSession) => {
    const parent = await Study.findOneAndUpdate({ _id: studyId, owner: userId }, { $inc: { scheduleRevision: 1 } }, { session, strict: false });
    if (!parent) throw new GoogleSyncError();
    const connection = await Connection.findOneAndUpdate({ owner: userId, study: studyId, leaseUntil: { $lte: new Date() } }, { $set: { status: "DISCONNECTED", refreshToken: "" } }, { session });
    if (!connection) throw new GoogleSyncError();
    await Job.deleteMany({ connection: connection._id }, { session });
    await State.deleteMany({ owner: userId }, { session });
  });
}
// Study deletion must not silently discard queued remote deletions. Disconnect explicitly first.
export class GoogleStudyConnectedError extends Error {}
export async function assertGoogleDisconnected(studyId: string, session: ClientSession) {
  if (await Connection.exists({ study: studyId, status: { $in: ["ACTIVE", "CONNECTING"] } }).session(session)) throw new GoogleStudyConnectedError("Google Calendar 연결을 먼저 해제해 주세요.");
}
