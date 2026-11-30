/* eslint-disable @typescript-eslint/no-require-imports -- Runs against the disposable local replica set. */
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const worker = (userId, kind) => promisify(execFile)(process.execPath, [path.join(__dirname, "chat-limit-worker.cjs"), userId, kind], { env: process.env }).then(({ stdout }) => JSON.parse(stdout));

module.exports = async function checkLimits(db, users, request, roomId) {
  const id = String(users[2]._id);
  const guards = db.collection("chatguards");
  await guards.deleteOne({ _id: id });
  const streams = await Promise.all(Array.from({ length: 6 }, () => request(2, "/api/messages/stream")));
  const accepted = streams.filter((response) => response.status === 200);
  assert.equal(accepted.length, 5);
  const denied = streams.find((response) => response.status === 429);
  assert.ok(denied);
  assert.equal(denied.headers.get("retry-after"), "5");
  // A second Node process observes the same five leases as the HTTP server.
  assert.equal((await worker(id, "open")).status, 429);
  await accepted[0].body.cancel();
  let released = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    if ((await guards.findOne({ _id: id })).streams.length < 5) { released = true; break; }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(released, "disconnect must release the token");
  const replacement = await request(2, "/api/messages/stream");
  assert.equal(replacement.status, 200);
  await Promise.all([...accepted.slice(1), replacement].map((response) => response.body.cancel()));
  await guards.deleteOne({ _id: id });
  // A crashed worker has no disconnect hook. Expiry, not TTL deletion, frees it.
  const abandoned = await worker(id, "open");
  assert.ok(abandoned.token);
  await guards.updateOne({ _id: id }, { $set: { "streams.0.expiresAt": new Date(0) } });
  const recovered = await request(2, "/api/messages/stream");
  assert.equal(recovered.status, 200);
  assert.ok(!(await guards.findOne({ _id: id })).streams.some((entry) => entry.token === abandoned.token));
  await recovered.body.cancel();
  await guards.deleteOne({ _id: id });
  await worker(id, "send");
  const send = await request(2, "/api/messages", { roomId, content: "blocked by shared send window", clientMessageId: randomUUID() });
  assert.equal(send.status, 429);
  assert.equal(send.headers.get("retry-after"), "60");
  const form = new FormData(); form.set("content", "legacy bypass attempt");
  const legacy = await require("./chat-regressions.cjs").legacyActions(id).sendMessageAction(roomId, {}, form);
  assert.match(legacy.error, /요청이 너무 많/);
  // Expire the bucket without waiting a minute; the next request reaches authz.
  await guards.updateOne({ _id: id }, { $set: { "buckets.send.resetAt": new Date(0) } });
  assert.equal((await request(2, "/api/messages", { roomId, content: "window reset", clientMessageId: randomUUID() })).status, 404);
  await guards.deleteOne({ _id: id });
  // Repeated normal 24s rotations use the same admission path; bound fast churn.
  const rotation = await request(2, "/api/messages/stream");
  assert.equal(rotation.status, 200);
  const reader = rotation.body.getReader();
  while (!(await reader.read()).done) { /* Drain the real 24-second rotation. */ }
  reader.releaseLock();
  const reconnected = await request(2, "/api/messages/stream");
  assert.equal(reconnected.status, 200);
  await reconnected.body.cancel();
  await guards.updateOne({ _id: id }, { $set: { "buckets.open": { count: 30, resetAt: new Date(Date.now() + 60_000) } } });
  assert.equal((await request(2, "/api/messages/stream")).status, 429);
  console.log("PASS: shared 5-stream cap across processes, disconnect release, crashed lease expiry, reconnect admission, send window and Retry-After.");
};
