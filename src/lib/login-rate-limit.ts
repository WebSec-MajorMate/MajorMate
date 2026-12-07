import "server-only";
import { createHash } from "node:crypto";
import { CommunityThrottle } from "@/models/CommunitySupport";

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;

// The shared MongoDB bucket works across serverless instances. TTL is cleanup,
// not the enforcement mechanism: the current window is part of the key.
export async function checkLoginRateLimit(email: string, now = Date.now()) {
  const bucket = Math.floor(now / WINDOW_MS);
  const emailHash = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  const key = `login:${emailHash}:${bucket}`;
  await CommunityThrottle.init();
  try {
    const result = await CommunityThrottle.findOneAndUpdate(
      { key },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * WINDOW_MS) } },
      { upsert: true, returnDocument: "after" },
    ).lean();
    return !!result && result.count <= MAX_ATTEMPTS;
  } catch (error) {
    // Concurrent first requests can race on the unique index. Fail closed.
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) return false;
    throw error;
  }
}
