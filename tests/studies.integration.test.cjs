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
const googleSync = require("./schedule-loader.cjs")({
  "@/lib/mongodb": { connectToDatabase: async () => mongoose },
})("src/lib/google-calendar-sync.ts");
const actions = load("src/app/actions/studies.ts", {
  "@/lib/google-calendar-sync": googleSync,
  "@/auth": { auth: async () => ({ user: { id: identity.getStore() } }) },
  "@/lib/mongodb": { connectToDatabase: async () => mongoose },
  "@/lib/study-validation": validation,
  "@/models/Study": Study,
  "@/models/StudyApplication": Application,
  "@/models/StudySchedule": Schedule,
  "next/cache": { revalidatePath: () => {} },
  "next/navigation": { redirect: (url) => { throw new Error(`REDIRECT:${url}`); } },
});

// searchStudies가 owner를 populate하므로 최소한의 User 모델을 등록한다.
const User = mongoose.models.User || mongoose.model("User", new mongoose.Schema({ nickname: String, major: String, grade: Number }));
const studiesLib = load("src/lib/studies.ts", {
  "server-only": {},
  "@/lib/mongodb": { connectToDatabase: async () => mongoose },
  "@/lib/study-constants": constants,
  "@/lib/study-validation": validation,
  "@/models/Study": Study,
  "@/models/StudyApplication": Application,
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function studyWithoutApplication(overrides = {}) {
  const study = await Study.create({
    owner, title: "스터디 테스트", subject: "웹 보안", category: "전공",
    description: "스터디 참여와 인원 정합성 테스트", meetingDays: ["월"],
    meetingTime: "19:00", meetingType: "ONLINE", maxMembers: 3, currentMembers: 1, ...overrides,
  });
  return String(study._id);
}

function applicationForm(message = "함께 공부하고 싶습니다") {
  const form = new FormData();
  form.set("message", message);
  return form;
}

function editForm(overrides = {}) {
  const values = {
    title: "수정된 스터디 제목", subject: "웹 보안", category: "전공",
    description: "스터디 수정 경합 테스트용 소개글입니다", meetingTime: "19:00", meetingType: "ONLINE", maxMembers: "3",
    ...overrides,
  };
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, String(value));
  form.append("meetingDays", "월");
  return form;
}

before(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: "7.0.24" }, replSet: { count: 1, ip: "127.0.0.1" } });
  await mongoose.connect(replica.getUri("study_integration_test"));
  await Promise.all([Study.init(), Application.init(), Schedule.init()]);
  await User.create({ _id: owner, nickname: "그룹장", major: "컴퓨터공학", grade: 3 });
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

// ---- 리뷰 반영: 참여 신청 vs 스터디 삭제 경합 ------------------------------------------------

test("an application cannot be created for a study deleted between the check and the insert", async () => {
  const studyId = await studyWithoutApplication();
  const originalCreate = Application.create;
  let deletion;
  Application.create = async function (...args) {
    // 신청 가능 여부를 확인한 직후, 신청서가 저장되기 직전에 그룹장이 삭제하는 상황을 재현한다.
    Application.create = originalCreate;
    deletion = as(owner, () => actions.deleteStudyAction(studyId)).catch((error) => error);
    await Promise.race([deletion, sleep(300)]);
    return originalCreate.apply(this, args);
  };
  try {
    await as(applicant, () => actions.applyToStudyAction(studyId, {}, applicationForm()));
  } finally {
    Application.create = originalCreate;
  }
  assert.ok(deletion, "신청서 저장 직전 단계에 도달해야 한다");
  assert.match(String((await deletion).message), /^REDIRECT:\/studies$/);
  assert.equal(await Study.exists({ _id: studyId }), null);
  assert.equal(await Application.countDocuments({ study: studyId }), 0);
});

test("concurrent apply and delete never leave an orphan application", async () => {
  for (let i = 0; i < 20; i++) {
    const studyId = await studyWithoutApplication();
    const [, deletion] = await Promise.allSettled([
      as(applicant, () => actions.applyToStudyAction(studyId, {}, applicationForm())),
      as(owner, () => actions.deleteStudyAction(studyId)),
    ]);
    assert.equal(deletion.status, "rejected");
    assert.match(String(deletion.reason.message), /^REDIRECT:\/studies$/);
    assert.equal(await Study.exists({ _id: studyId }), null);
    assert.equal(await Application.countDocuments({ study: studyId }), 0);
  }
});

test("applying still enforces duplicate, owner, capacity and status rules", async () => {
  const studyId = await studyWithoutApplication();
  const first = await as(applicant, () => actions.applyToStudyAction(studyId, {}, applicationForm()));
  assert.match(first.message, /참여 신청을 보냈습니다/);
  assert.equal((await Application.findOne({ study: studyId, applicant }).lean()).status, "PENDING");
  assert.match((await as(applicant, () => actions.applyToStudyAction(studyId, {}, applicationForm()))).message, /이미 참여 신청/);
  assert.match((await as(owner, () => actions.applyToStudyAction(studyId, {}, applicationForm()))).message, /본인이 만든 스터디/);

  const fullId = await studyWithoutApplication({ maxMembers: 2, currentMembers: 2 });
  assert.match((await as(outsider, () => actions.applyToStudyAction(fullId, {}, applicationForm()))).message, /모두 찼/);
  const closedId = await studyWithoutApplication({ status: "CLOSED" });
  assert.match((await as(outsider, () => actions.applyToStudyAction(closedId, {}, applicationForm()))).message, /모집 중인 스터디가 아닙니다/);
  const missingId = String(new mongoose.Types.ObjectId());
  assert.match((await as(outsider, () => actions.applyToStudyAction(missingId, {}, applicationForm()))).message, /모집 중인 스터디가 아닙니다/);
  assert.equal(await Application.countDocuments({ study: { $in: [fullId, closedId, missingId] } }), 0);
});

test("simultaneous applications from one user create exactly one application", async () => {
  const studyId = await studyWithoutApplication();
  await Promise.all(Array.from({ length: 5 }, () => as(applicant, () => actions.applyToStudyAction(studyId, {}, applicationForm()))));
  assert.equal(await Application.countDocuments({ study: studyId, applicant }), 1);
});

// ---- 리뷰 반영: 모집글 수정 후 자동 마감 경합 -------------------------------------------------

test("auto-close after an edit does not overwrite a concurrent capacity increase and reopen", async () => {
  const { studyId } = await fixture({ maxMembers: 5, currentMembers: 2 });
  const originalUpdateOne = Study.updateOne;
  Study.updateOne = function (...args) {
    Study.updateOne = originalUpdateOne;
    // 수정 결과 확인과 마감 쿼리 사이에 다른 요청이 정원을 늘리고 모집을 재개한 상황을 재현한다.
    return Study.collection
      .updateOne({ _id: new mongoose.Types.ObjectId(studyId) }, { $set: { maxMembers: 6, status: "RECRUITING" } })
      .then(() => originalUpdateOne.apply(this, args));
  };
  try {
    await assert.rejects(as(owner, () => actions.updateStudyAction(studyId, {}, editForm({ maxMembers: 2 }))), /REDIRECT:\/studies\//);
  } finally {
    Study.updateOne = originalUpdateOne;
  }
  const study = await Study.findById(studyId).lean();
  assert.equal(study.maxMembers, 6);
  assert.equal(study.status, "RECRUITING");
});

test("an edit that fills the capacity closes recruitment", async () => {
  const { studyId } = await fixture({ maxMembers: 5, currentMembers: 2 });
  await assert.rejects(as(owner, () => actions.updateStudyAction(studyId, {}, editForm({ maxMembers: 2 }))), /REDIRECT:\/studies\//);
  const study = await Study.findById(studyId).lean();
  assert.equal(study.maxMembers, 2);
  assert.equal(study.status, "CLOSED");
});

test("an edit cannot lower capacity below current members and non-owners cannot edit", async () => {
  const { studyId } = await fixture({ maxMembers: 5, currentMembers: 3 });
  const lowered = await as(owner, () => actions.updateStudyAction(studyId, {}, editForm({ maxMembers: 2 })));
  assert.ok(lowered.fieldErrors?.maxMembers?.length);
  const hijack = await as(outsider, () => actions.updateStudyAction(studyId, {}, editForm({ title: "탈취 시도 제목" })));
  assert.match(hijack.message, /수정 권한/);
  const study = await Study.findById(studyId).lean();
  assert.equal(study.maxMembers, 5);
  assert.equal(study.title, "스터디 테스트");
});

// ---- 리뷰 반영: 카테고리가 없는 기존 문서 검색 ------------------------------------------------

test("searching the default category also finds legacy studies without a category", async () => {
  const marker = "레거시카테고리검증";
  const base = { owner, subject: "웹 보안", description: "카테고리 호환 검색 테스트용 소개글", meetingDays: ["월"], meetingTime: "19:00", meetingType: "ONLINE", maxMembers: 3, currentMembers: 1, status: "RECRUITING" };
  // Mongoose 기본값을 거치지 않도록 카테고리 필드 없이 직접 저장해 기존 문서를 재현한다.
  await Study.collection.insertOne({ ...base, title: `${marker} 필드없음`, createdAt: new Date(), updatedAt: new Date() });
  await Study.collection.insertOne({ ...base, title: `${marker} null`, category: null, createdAt: new Date(), updatedAt: new Date() });
  await Study.create({ ...base, title: `${marker} 명시 기타`, category: "기타" });
  await Study.create({ ...base, title: `${marker} 전공`, category: "전공" });

  const titles = async (filters) => (await studiesLib.searchStudies({ q: marker, status: "ALL", ...filters })).map((study) => study.title).sort();
  assert.deepEqual(await titles({ category: "기타" }), [`${marker} null`, `${marker} 명시 기타`, `${marker} 필드없음`].sort());
  assert.deepEqual(await titles({ category: "전공" }), [`${marker} 전공`]);
  assert.equal((await titles({})).length, 4);
  const legacy = (await studiesLib.searchStudies({ q: `${marker} 필드없음`, status: "ALL" }))[0];
  assert.equal(legacy.category, "기타");
});
