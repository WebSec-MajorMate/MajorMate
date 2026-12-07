/* eslint-disable @typescript-eslint/no-require-imports -- Independent process tests shared MongoDB limits. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const mongoose = require("mongoose");

async function main() {
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost):/.test(process.env.MONGODB_URI ?? "")) throw new Error("Local DB only");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src/lib/chat-limits.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const testModule = { exports: {} };
    vm.runInNewContext(code, { module: testModule, exports: testModule.exports, Date,
      require: (name) => name === "server-only" ? {} : name === "@/lib/mongodb" ? { connectToDatabase: async () => mongoose } : require(name),
    });
    const limits = testModule.exports;
    const userId = process.argv[2];
    if (process.argv[3] === "send") {
      for (let index = 0; index < 30; index++) await limits.limitChatRequest(userId, "send");
      console.log(JSON.stringify({ consumed: 30 }));
    } else console.log(JSON.stringify({ token: await limits.acquireChatStream(userId) }));
  } catch (error) {
    if (error.status === 429) console.log(JSON.stringify({ status: 429 }));
    else throw error;
  } finally { await mongoose.disconnect(); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
