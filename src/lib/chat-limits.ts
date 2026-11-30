import "server-only";
import { randomUUID } from "node:crypto";
import { Schema, model, models, type Model } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";

export class ChatLimitError extends Error {
  readonly status = 429;
  constructor(message: string, public retryAfter: number) { super(message); }
}

type GuardRecord = {
  _id: string;
  streams: { token: string; expiresAt: Date }[];
  buckets: Record<string, { count: number; resetAt: Date }>;
  expiresAt: Date;
};
const schema = new Schema<GuardRecord>({
  _id: String,
  streams: [{ _id: false, token: String, expiresAt: Date }],
  buckets: Schema.Types.Mixed,
  expiresAt: Date,
}, { versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const Guard = (models.ChatGuard as Model<GuardRecord>) || model<GuardRecord>("ChatGuard", schema);
const collection = () => Guard.db.collection<GuardRecord>(Guard.collection.name);
const LEASE_MS = 45_000;
const liveStreams = { $filter: { input: { $ifNull: ["$streams", []] }, as: "lease", cond: { $gt: ["$$lease.expiresAt", "$$NOW"] } } };
const deadline = (ms: number) => ({ $add: ["$$NOW", ms] });

async function initialize(userId: string) {
  await connectToDatabase();
  await Guard.init();
  try {
    await collection().updateOne({ _id: userId }, { $setOnInsert: { streams: [], buckets: {}, expiresAt: new Date(Date.now() + 120_000) } }, { upsert: true });
  } catch (error) {
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
  }
}

const rates = { send: 30, start: 10, read: 60, query: 120, open: 30 } as const;

export async function limitChatRequest(userId: string, kind: keyof typeof rates) {
  await initialize(userId);
  const bucket = `$buckets.${kind}`;
  const expired = { $lte: [{ $ifNull: [`${bucket}.resetAt`, new Date(0)] }, "$$NOW"] };
  const result = await collection().updateOne({ _id: userId, $expr: { $or: [expired, { $lt: [{ $ifNull: [`${bucket}.count`, 0] }, rates[kind]] }] } }, [{ $set: {
    [`buckets.${kind}`]: { $cond: [expired, { count: 1, resetAt: deadline(60_000) }, { count: { $add: [`${bucket}.count`, 1] }, resetAt: `${bucket}.resetAt` }] },
    expiresAt: deadline(120_000),
  } }]);
  if (!result.matchedCount) throw new ChatLimitError("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.", 60);
}

export async function acquireChatStream(userId: string) {
  await limitChatRequest(userId, "open");
  const token = randomUUID();
  const result = await collection().updateOne({ _id: userId, $expr: { $lt: [{ $size: liveStreams }, 5] } }, [{ $set: {
    streams: { $concatArrays: [liveStreams, [{ token, expiresAt: deadline(LEASE_MS) }]] }, expiresAt: deadline(120_000),
  } }]);
  if (!result.matchedCount) throw new ChatLimitError("동시에 열 수 있는 채팅 화면은 5개입니다. 다른 화면을 닫고 다시 시도해 주세요.", 5);
  return token;
}

export async function releaseChatStream(userId: string, token: string) {
  await collection().updateOne({ _id: userId }, { $pull: { streams: { token } } });
}

