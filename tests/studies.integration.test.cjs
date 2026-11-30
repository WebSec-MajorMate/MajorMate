/* eslint-disable @typescript-eslint/no-require-imports -- Node adapter executes the real server actions against an isolated replica set. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const mongoose = require("mongoose");
const ts = require("typescript");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

function load(file, mocks = {}) {
  const filename = path.resolve(__dirname, "..", file);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const testModule = { exports: {} };
  vm.runInNewContext(code, {
    module: testModule, exports: testModule.exports, console,
    require: (name) => Object.hasOwn(mocks, name) ? mocks[name] : require(name),
  }, { filename });
  return testModule.exports;
}

const constants = load("src/lib/study-constants.ts");
const validation = load("src/lib/study-validation.ts", { "@/lib/study-constants": constants });
const Study = load("src/models/Study.ts", { "@/lib/study-constants": constants }).default;
const Application = load("src/models/StudyApplication.ts").default;
const Schedule = load("src/models/StudySchedule.ts").default;
const identity = new AsyncLocalStorage();
const actions = load("src/app/actions/studies.ts", {
  "@/auth": { auth: async () => ({ user: { id: identity.getStore() } }) },
  "@/lib/mongodb": { connectToDatabase: async () => mongoose },
  "@/lib/study-validation": validation,
  "@/models/Study": Study,
  "@/models/StudyApplication": Application,
  "@/models/StudySchedule": Schedule,
  "next/cache": { revalidatePath: () => {} },
  "next/navigation": { redirect: (url) => { throw new Error(`REDIRECT:${url}`); } },
});

let replica;
const owner = new mongoose.Types.ObjectId();
const applicant = new mongoose.Types.ObjectId();
const outsider = new mongoose.Types.ObjectId();
const as = (user, fn) => identity.run(String(user), fn);

async function fixture({ maxMembers = 3, currentMembers = 1, status = "RECRUITING", applicationStatus = "PENDING" } = {}) {
  const study = await Study.create({
    owner, title: "스터디 테스트", subject: "웹 보안", category: "전공",
    description: "스터디 참여와 인원 정합성 테스트", meetingDays: ["월"],
    meetingTime: "19:00", meetingType: "ONLINE", maxMembers, currentMembers, status,
  });
  const application = await Application.create({ study: study._id, applicant, message: "함께 공부하고 싶습니다", status: applicationStatus });
  return { studyId: String(study._id), applicationId: String(application._id) };
}

before(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: "7.0.24" }, replSet: { count: 1, ip: "127.0.0.1" } });
  await mongoose.connect(replica.getUri("study_integration_test"));
  await Promise.all([Study.init(), Application.init(), Schedule.init()]);
});

after(async () => {
  await mongoose.disconnect();
  if (replica) await replica.stop();
});

test("approval and cancellation races preserve membership and capacity", async () => {
  for (let i = 0; i < 20; i++) {
    const { studyId, applicationId } = await fixture();
    await Promise.all([
      as(owner, () => actions.reviewStudyApplicationAction(studyId, applicationId, "APPROVED")),
      as(applicant, () => actions.cancelStudyApplicationAction(studyId)),
    ]);
    const [study, application] = await Promise.all([Study.findById(studyId).lean(), Application.findById(applicationId).lean()]);
    assert.ok(!application || application.status === "APPROVED");
    assert.equal(study.currentMembers, application ? 2 : 1);
  }
});

test("a cancellation completed before approval cannot increase the count", async () => {
  const { studyId, applicationId } = await fixture();
  await as(applicant, () => actions.cancelStudyApplicationAction(studyId));
  await as(owner, () => actions.reviewStudyApplicationAction(studyId, applicationId, "APPROVED"));
  assert.equal(await Application.findById(applicationId).lean(), null);
  assert.equal((await Study.findById(studyId).lean()).currentMembers, 1);
});

test("an approval completed before cancellation keeps the membership", async () => {
  const { studyId, applicationId } = await fixture();
  await as(owner, () => actions.reviewStudyApplicationAction(studyId, applicationId, "APPROVED"));
  await as(applicant, () => actions.cancelStudyApplicationAction(studyId));
  assert.equal((await Application.findById(applicationId).lean()).status, "APPROVED");
  assert.equal((await Study.findById(studyId).lean()).currentMembers, 2);
});

test("a full study leaves the application pending and does not increment the count", async () => {
  const { studyId, applicationId } = await fixture({ maxMembers: 2, currentMembers: 2 });
  await as(owner, () => actions.reviewStudyApplicationAction(studyId, applicationId, "APPROVED"));
  assert.equal((await Application.findById(applicationId).lean()).status, "PENDING");
  assert.equal((await Study.findById(studyId).lean()).currentMembers, 2);
});

test("duplicate approvals increment once and non-owners cannot approve", async () => {
  const { studyId, applicationId } = await fixture();
  await assert.rejects(as(outsider, () => actions.reviewStudyApplicationAction(studyId, applicationId, "APPROVED")), /REDIRECT/);
  await Promise.all(Array.from({ length: 2 }, () => as(owner, () => actions.reviewStudyApplicationAction(studyId, applicationId, "APPROVED"))));
  assert.equal((await Application.findById(applicationId).lean()).status, "APPROVED");
  assert.equal((await Study.findById(studyId).lean()).currentMembers, 2);
});

test("concurrent removal and voluntary leave decrement only once", async () => {
  const { studyId, applicationId } = await fixture({ currentMembers: 2, applicationStatus: "APPROVED" });
  await Promise.all([
    as(owner, () => actions.removeStudyMemberAction(studyId, applicationId)),
    as(applicant, () => actions.leaveStudyAction(studyId)),
  ]);
  assert.equal((await Study.findById(studyId).lean()).currentMembers, 1);
  const application = await Application.findById(applicationId).lean();
  assert.ok(!application || application.status === "REMOVED");
});

test("a failed schedule deletion rolls back the study and application deletion", async () => {
  const { studyId, applicationId } = await fixture();
  const original = Schedule.deleteMany;
  Schedule.deleteMany = async () => { throw new Error("simulated schedule failure"); };
  try {
    await assert.rejects(as(owner, () => actions.deleteStudyAction(studyId)), /simulated schedule failure/);
    assert.ok(await Study.exists({ _id: studyId }));
    assert.ok(await Application.exists({ _id: applicationId }));
  } finally {
    Schedule.deleteMany = original;
  }
});
