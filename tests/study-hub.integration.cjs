/* eslint-disable @typescript-eslint/no-require-imports -- Isolated localhost MongoDB replica-set integration tests. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

let currentUser;
const load = require("./schedule-loader.cjs")({
  "@/lib/mongodb": { connectToDatabase: async () => mongoose },
  "@/auth": { auth: async () => currentUser ? { user: { id: currentUser } } : null },
  "next/cache": { revalidatePath: () => {} },
  "next/navigation": { redirect: (url) => { throw new Error(`REDIRECT:${url}`); } },
});
const hub = load("src/lib/study-hub.ts");
const studies = load("src/lib/studies.ts");
const profiles = load("src/lib/profile.ts");
const profileValidation = load("src/lib/profile-validation.ts");
const profilePosts = load("src/lib/profile-posts.ts");
const loginRateLimit = load("src/lib/login-rate-limit.ts");
const { safeCallbackUrl } = load("src/lib/auth-config.ts");
const avatarActions = load("src/app/actions/profile-avatar.ts");
const avatarRoute = load("src/app/api/users/[userId]/avatar/route.ts");
const community = load("src/lib/community.ts");
const actions = load("src/app/actions/study-hub.ts");
const studyActions = load("src/app/actions/studies.ts");
const route = load("src/app/api/studies/[studyId]/chat/route.ts");
const fileRoute = load("src/app/api/studies/[studyId]/messages/[messageId]/attachment/route.ts");
const Study = load("src/models/Study.ts").default;
const Application = load("src/models/StudyApplication.ts").default;
const User = load("src/models/User.ts").default;
const Schedule = load("src/models/StudySchedule.ts").default;
const Post = load("src/models/Post.ts").default;
const Comment = load("src/models/Comment.ts").default;
const { StudyChannel, StudyMessage, StudyNotice, StudyAttendance } = load("src/models/StudyHub.ts");
const { seoulDay, shiftDay } = load("src/lib/calendar-dates.ts");
let replica, owner, member, pending, outsider, studyId;

function request(query = "") { return new Request(`http://localhost/api/studies/${studyId}/chat${query}`); }
function context(id = studyId) { return { params: Promise.resolve({ studyId: id }) }; }
function form(content) { const data = new FormData(); data.set("content", content); return data; }

before(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: "7.0.24", downloadDir: path.join(__dirname, "../node_modules/.cache/mongodb-binaries") }, replSet: { count: 1, ip: "127.0.0.1", storageEngine: "wiredTiger" } });
  await mongoose.connect(replica.getUri("study_hub_test"));
  await Promise.all([User.init(), Study.init(), Application.init(), Schedule.init(), StudyMessage.init(), StudyNotice.init(), StudyAttendance.init()]);
  const users = await User.create(["owner", "member", "pending", "outsider"].map((name) => ({ name: `${name} name`, nickname: `${name} nickname`, email: `${name}@example.test`, passwordHash: "hidden", major: "컴퓨터", grade: 2, bio: "소개", studyTags: ["꾸준함"] })));
  [owner, member, pending, outsider] = users.map((user) => String(user._id));
  const study = await Study.create({ owner, title: "study test", subject: "test", description: "test description", meetingDays: ["월"], meetingTime: "19:00", meetingType: "ONLINE", maxMembers: 5, currentMembers: 2 });
  studyId = String(study._id);
  await Application.create([{ study: studyId, applicant: member, message: "member test", status: "APPROVED" }, { study: studyId, applicant: pending, message: "pending test", status: "PENDING" }]);
});

after(async () => { await mongoose.disconnect(); if (replica) await replica.stop(); });

test("login limits use a shared atomic per-account window and expire by window", async () => {
  const now = 1800000000000;
  const results = await Promise.all(Array.from({ length: 12 }, () => loginRateLimit.checkLoginRateLimit("RATE@example.test", now)));
  assert.ok(results.filter(Boolean).length <= 5);
  assert.equal(await loginRateLimit.checkLoginRateLimit("rate@example.test", now), false);
  assert.equal(await loginRateLimit.checkLoginRateLimit("other@example.test", now), true);
  assert.equal(await loginRateLimit.checkLoginRateLimit("rate@example.test", now + 60000), true);
});

test("login return paths reject external and browser-normalized redirects", () => {
  for (const path of ["//evil.invalid", "/\\evil.invalid", "/\tevil.invalid", "https://evil.invalid/"]) {
    assert.equal(safeCallbackUrl(path), "/my");
  }
  assert.equal(safeCallbackUrl("/studies?tab=mine#list"), "/studies?tab=mine#list");
});

test("chat endpoints and writes require a valid logged-in approved member", async () => {
  currentUser = undefined;
  assert.equal((await route.GET(request(), context())).status, 401);
  currentUser = pending;
  assert.equal((await route.GET(request(), context())).status, 403);
  assert.equal((await actions.sendStudyMessageAction(studyId, form("접근 시도"))).ok, false);
  assert.equal(await hub.getHubOverview(studyId, pending), null);
  currentUser = outsider;
  assert.equal((await actions.checkStudyAttendanceAction(studyId)).ok, false);
  assert.equal(await StudyMessage.countDocuments({ study: studyId }), 0);
  currentUser = member;
  assert.equal((await route.GET(request(), context("invalid"))).status, 400);
  assert.equal((await route.GET(request("?before=invalid"), context())).status, 400);
  assert.equal((await actions.sendStudyMessageAction(studyId, form("<script>alert(1)</script>"))).ok, true);
  assert.equal((await actions.sendStudyMessageAction(studyId, form("x".repeat(1001)))).ok, false);
  await assert.rejects(hub.sendHubMessage(studyId, member, { $ne: "" }));
  const response = await route.GET(request(), context());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const page = await response.json();
  assert.equal(page.messages[0].content, "<script>alert(1)</script>");
  assert.equal(page.messages[0].authorId, member);
});

test("messages can be paged both backward and forward without missing items", async () => {
  await StudyMessage.insertMany(Array.from({ length: 105 }, (_, index) => ({ study: studyId, author: owner, content: `message ${index}`, createdAt: new Date(1700000000000 + index * 1000) })));
  const newest = await hub.getHubMessages(studyId, owner);
  assert.equal(newest.messages.length, 50);
  assert.equal(newest.hasMore, true);
  const older = await hub.getHubMessages(studyId, owner, { direction: "before", id: newest.messages[0].id });
  const oldest = await hub.getHubMessages(studyId, owner, { direction: "before", id: older.messages[0].id });
  assert.equal(oldest.hasMore, false);
  const ids = [...oldest.messages, ...older.messages, ...newest.messages].map((message) => message.id);
  assert.equal(new Set(ids).size, 106);
  const after = await hub.getHubMessages(studyId, owner, { direction: "after", id: oldest.messages[0].id });
  assert.equal(after.hasMore, true);
  assert.equal(after.messages[0].id, ids[1]);
});

test("channels isolate messages and only a closed study's leader can create them", async () => {
  await assert.rejects(hub.createHubChannel(studyId, owner, "과제"));
  await Study.updateOne({ _id: studyId }, { $set: { status: "CLOSED" } });
  await assert.rejects(hub.createHubChannel(studyId, member, "과제"));
  await assert.rejects(hub.createHubChannel(studyId, pending, "과제"));
  await assert.rejects(hub.createHubChannel(studyId, owner, { $ne: "" }));
  const channel = await hub.createHubChannel(studyId, owner, "과제");
  await assert.rejects(hub.createHubChannel(studyId, owner, "과제"));
  await hub.sendHubMessage(studyId, member, "채널 메시지", channel);
  assert.equal((await hub.getHubMessages(studyId, owner, undefined, channel)).messages[0].content, "채널 메시지");
  assert.equal((await hub.getHubMessages(studyId, member)).messages.some((item) => item.content === "채널 메시지"), false);
  assert.equal(await hub.getHubMessages(studyId, pending, undefined, channel), null);
  await assert.rejects(hub.sendHubMessage(studyId, outsider, "권한 없음", channel));
  await assert.rejects(hub.getHubMessages(studyId, owner, undefined, String(new mongoose.Types.ObjectId())));
  currentUser = member;
  assert.equal((await route.GET(request(`?channel=${channel}`), context())).status, 200);
  currentUser = outsider;
  assert.equal((await route.GET(request(`?channel=${channel}`), context())).status, 403);
});

test("attachments stay scoped to study members and preserve file-only messages", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");
  const channel = await StudyChannel.findOne({ study: studyId });
  const data = form("");
  data.set("file", new Blob([png], { type: "image/png" }), "이미지.png");
  currentUser = member;
  assert.equal((await actions.sendStudyMessageAction(studyId, data, String(channel._id))).ok, true);
  const stored = await StudyMessage.findOne({ study: studyId, channel: channel._id, "attachment.name": "이미지.png" }).lean();
  assert.ok(stored);
  const visible = (await hub.getHubMessages(studyId, owner, undefined, String(channel._id))).messages.find((item) => item.id === String(stored._id));
  assert.equal(visible.content, "");
  assert.equal(visible.attachment.name, "이미지.png");
  assert.equal(JSON.stringify(visible).includes("data"), false);
  const ctx = { params: Promise.resolve({ studyId, messageId: String(stored._id) }) };
  const download = (query = "") => new Request(`http://localhost/api/studies/${studyId}/messages/${stored._id}/attachment${query}`);
  currentUser = undefined;
  assert.equal((await fileRoute.GET(download(), ctx)).status, 401);
  currentUser = outsider;
  assert.equal((await fileRoute.GET(download(), ctx)).status, 404);
  currentUser = pending;
  assert.equal((await fileRoute.GET(download(), ctx)).status, 404);
  currentUser = owner;
  const response = await fileRoute.GET(download(), ctx);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  const saved = await fileRoute.GET(download("?download=1"), ctx);
  assert.match(saved.headers.get("content-disposition"), /^attachment;/);
  assert.equal(saved.headers.get("content-type"), "application/octet-stream");
  assert.equal((await fileRoute.GET(download(), { params: Promise.resolve({ studyId: String(new mongoose.Types.ObjectId()), messageId: String(stored._id) }) })).status, 404);
  await Application.updateOne({ study: studyId, applicant: member }, { $set: { status: "REMOVED" } });
  currentUser = member;
  assert.equal((await fileRoute.GET(download(), ctx)).status, 404);
  await Application.updateOne({ study: studyId, applicant: member }, { $set: { status: "APPROVED" } });
});

test("attachment validation rejects spoofed, oversized and unsafe files", async () => {
  currentUser = member;
  for (const [name, contents, type] of [
    ["위장.png", "<svg onload=alert(1)>", "image/png"],
    ["danger.svg", "<svg></svg>", "image/svg+xml"],
    ["위장.pdf", "not a pdf", "application/pdf"],
    ["../escape.txt", "hello", "text/plain"],
    ["too-large.txt", "x".repeat(2 * 1024 * 1024 + 1), "text/plain"],
  ]) {
    const data = form("첨부 테스트");
    data.set("file", new Blob([contents], { type }), name);
    assert.equal((await actions.sendStudyMessageAction(studyId, data)).ok, false, name);
  }
  const data = form("");
  data.set("file", new Blob(["과제 설명"], { type: "text/plain" }), "과제.txt");
  assert.equal((await actions.sendStudyMessageAction(studyId, data)).ok, true);
  const saved = await StudyMessage.findOne({ study: studyId, "attachment.name": "과제.txt" });
  const ctx = { params: Promise.resolve({ studyId, messageId: String(saved._id) }) };
  const response = await fileRoute.GET(new Request("http://localhost/test"), ctx);
  assert.match(response.headers.get("content-disposition"), /^attachment;/);
  assert.equal(response.headers.get("content-type"), "application/octet-stream");
});

test("only the leader can manage notices, and the study id scopes deletion", async () => {
  currentUser = member;
  assert.equal((await actions.createStudyNoticeAction(studyId, form("멤버 공지"))).ok, false);
  currentUser = owner;
  assert.equal((await actions.createStudyNoticeAction(studyId, form("내일 만나요"))).ok, true);
  const notice = await StudyNotice.findOne({ study: studyId });
  const other = await Study.create({ owner, title: "other test", subject: "test", description: "test description", meetingDays: ["화"], meetingTime: "20:00", meetingType: "ONLINE", maxMembers: 3 });
  assert.equal((await actions.deleteStudyNoticeAction(String(other._id), String(notice._id))).ok, false);
  currentUser = member;
  assert.equal((await actions.deleteStudyNoticeAction(studyId, String(notice._id))).ok, false);
  assert.ok(await StudyNotice.exists({ _id: notice._id }));
  currentUser = owner;
  assert.equal((await actions.deleteStudyNoticeAction(studyId, String(notice._id))).ok, true);
  await StudyNotice.insertMany(Array.from({ length: 53 }, (_, index) => ({ study: studyId, author: owner, content: `notice ${index}`, createdAt: new Date(1700000000000 + index * 1000) })));
  const first = await hub.getHubOverview(studyId, member);
  assert.equal(first.notices.length, 50);
  assert.ok(first.nextNoticeBefore);
  const next = await hub.getHubOverview(studyId, member, first.nextNoticeBefore);
  assert.equal(next.notices.length, 3);
  assert.equal(next.nextNoticeBefore, null);
  assert.equal(new Set([...first.notices, ...next.notices].map((item) => item.id)).size, 53);
});

test("attendance is once daily, continues yesterday and resets after a missed day", async () => {
  const today = seoulDay();
  const results = await Promise.all(Array.from({ length: 3 }, () => hub.checkHubAttendance(studyId, member)));
  assert.equal(results.filter((result) => !result.alreadyChecked).length, 1);
  assert.equal(await StudyAttendance.countDocuments({ study: studyId, user: member }), 1);
  await StudyAttendance.updateOne({ study: studyId, user: member }, { $set: { lastDay: shiftDay(today, -1), streak: 4 } });
  assert.equal((await hub.checkHubAttendance(studyId, member)).streak, 5);
  assert.equal((await hub.checkHubAttendance(studyId, member)).streak, 5);
  await StudyAttendance.updateOne({ study: studyId, user: member }, { $set: { lastDay: shiftDay(today, -2), streak: 8 } });
  const overview = await hub.getHubOverview(studyId, owner);
  assert.equal(overview.attendance.find((record) => record.userId === member).streak, 0);
  assert.equal((await hub.checkHubAttendance(studyId, member)).streak, 1);
  await assert.rejects(hub.checkHubAttendance(studyId, pending));
});

test("members see upcoming study schedules and excluded users do not", async () => {
  await Schedule.create([
    { study: studyId, creator: owner, title: "다가오는 모임", startDate: new Date(Date.now() + 3600000), endDate: new Date(Date.now() + 7200000), location: "온라인" },
    { study: studyId, creator: owner, title: "지난 모임", startDate: new Date(Date.now() - 7200000), endDate: new Date(Date.now() - 3600000) },
  ]);
  const overview = await hub.getHubOverview(studyId, member);
  assert.equal(overview.schedules.length, 1);
  assert.equal(overview.schedules[0].title, "다가오는 모임");
  assert.equal(overview.schedules[0].location, "온라인");
  assert.equal(await hub.getHubOverview(studyId, pending), null);
});

test("my groups include owner and approved membership only; public profiles exclude account secrets", async () => {
  const ownerGroups = await studies.getMyStudyGroups(owner);
  const memberGroups = await studies.getMyStudyGroups(member);
  assert.equal(ownerGroups.find((study) => study.id === studyId).membership, "OWNER");
  assert.equal(memberGroups.find((study) => study.id === studyId).membership, "MEMBER");
  assert.equal((await studies.getMyStudyGroups(pending)).length, 0);
  const profile = await profiles.getPublicProfile(member);
  assert.equal(profile.nickname, "member nickname");
  assert.ok(!Object.hasOwn(profile, "email"));
  assert.ok(!Object.hasOwn(profile, "name"));
  assert.ok(!Object.hasOwn(profile, "passwordHash"));
  assert.equal(await profiles.getPublicProfile("invalid"), null);
});

test("profile links reveal IDs only for named, visible community content", async () => {
  currentUser = outsider;
  const named = await Post.create({ author: owner, authorNickname: "테스트리더", category: "FREE", title: "공개 글", content: "공개 본문입니다", isAnonymous: false });
  const anonymous = await Post.create({ author: member, authorNickname: "테스트멤버", category: "FREE", title: "익명 글", content: "익명 본문입니다", isAnonymous: true });
  assert.equal((await community.getPostById(String(named._id), false)).authorId, owner);
  assert.equal(Object.hasOwn(await community.getPostById(String(anonymous._id), false), "authorId"), false);
  await Comment.create([
    { post: named._id, author: member, authorNickname: "테스트멤버", content: "공개 댓글", isAnonymous: false },
    { post: named._id, author: owner, authorNickname: "테스트리더", content: "익명 댓글", isAnonymous: true },
    { post: named._id, author: pending, authorNickname: "대기회원", content: "숨김 댓글", status: "HIDDEN" },
  ]);
  const comments = await community.getPostComments(String(named._id));
  assert.equal(comments.find((comment) => comment.content === "공개 댓글").authorId, member);
  assert.equal(Object.hasOwn(comments.find((comment) => comment.content === "익명 댓글"), "authorId"), false);
  assert.equal(Object.hasOwn(comments.find((comment) => comment.deleted), "authorId"), false);
});

test("profile links allow only safe HTTPS destinations and remain private from account fields", async () => {
  const base = { name: "테스트이름", nickname: "테스트닉네임", major: "컴퓨터공학", grade: 3, bio: "소개", studyTags: [], studyStyle: "ANY" };
  const good = profileValidation.profileSchema.safeParse({ ...base, githubUrl: "https://github.com/test", linkedinUrl: "https://www.linkedin.com/in/test", websiteUrl: "https://example.org" });
  assert.equal(good.success, true);
  for (const bad of ["javascript:alert(1)", "http://github.com/test", "https://github.com.evil.test/test", "https://user:pw@github.com/test"]) {
    assert.equal(profileValidation.profileSchema.safeParse({ ...base, githubUrl: bad }).success, false);
  }
  assert.equal(profileValidation.profileSchema.safeParse({ ...base, linkedinUrl: "https://linkedin.com.evil.test/test" }).success, false);
  assert.equal(profileValidation.profileSchema.safeParse({ ...base, websiteUrl: { $ne: "" } }).success, false);
  await profiles.updateMyProfile(owner, good.data);
  const publicProfile = await profiles.getPublicProfile(owner);
  assert.equal(publicProfile.githubUrl, "https://github.com/test");
  assert.equal(publicProfile.linkedinUrl, "https://www.linkedin.com/in/test");
  assert.equal(Object.hasOwn(publicProfile, "email"), false);
  assert.equal(Object.hasOwn(publicProfile, "name"), false);
  await User.updateOne({ _id: owner }, { $set: { websiteUrl: "javascript:alert(1)" } });
  assert.equal((await profiles.getPublicProfile(owner)).websiteUrl, "");
});

test("profile photos are validated, update only the session user, and are served to signed-in users", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");
  const data = new FormData();
  data.set("image", new Blob([png], { type: "image/png" }), "photo.png");
  data.set("userId", owner);
  currentUser = undefined;
  assert.equal((await avatarActions.changeProfileAvatarAction(data)).ok, false);
  currentUser = member;
  assert.equal((await avatarActions.changeProfileAvatarAction(data)).ok, true);
  assert.ok((await profiles.getPublicProfile(member)).avatarRevision);
  assert.equal((await profiles.getPublicProfile(owner)).avatarRevision, "");
  const ctx = { params: Promise.resolve({ userId: member }) };
  currentUser = undefined;
  assert.equal((await avatarRoute.GET(new Request("http://localhost/avatar"), ctx)).status, 401);
  currentUser = owner;
  const response = await avatarRoute.GET(new Request("http://localhost/avatar"), ctx);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  const spoof = new FormData(); spoof.set("image", new Blob(["<svg>bad</svg>"], { type: "image/png" }), "photo.png");
  currentUser = member;
  assert.equal((await avatarActions.changeProfileAvatarAction(spoof)).ok, false);
  const large = new FormData(); large.set("image", new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: "image/png" }), "photo.png");
  assert.equal((await avatarActions.changeProfileAvatarAction(large)).ok, false);
  assert.equal((await avatarActions.removeProfileAvatarAction()).ok, true);
  assert.equal((await avatarRoute.GET(new Request("http://localhost/avatar"), ctx)).status, 404);
});

test("my profile posts include only the owner's visible posts, including their anonymous posts", async () => {
  const rows = await Post.create([
    { author: owner, authorNickname: "테스트리더", category: "FREE", title: "내 공개 글", content: "테스트용 본문입니다", isAnonymous: false },
    { author: owner, authorNickname: "테스트리더", category: "FREE", title: "내 익명 글", content: "테스트용 본문입니다", isAnonymous: true },
    { author: owner, authorNickname: "테스트리더", category: "FREE", title: "내 숨긴 글", content: "테스트용 본문입니다", status: "HIDDEN" },
    { author: member, authorNickname: "테스트멤버", category: "FREE", title: "다른 회원 글", content: "테스트용 본문입니다" },
  ]);
  const result = await profilePosts.getMyProfilePosts(owner);
  assert.ok(result.posts.some((post) => post.id === String(rows[0]._id)));
  assert.equal(result.posts.find((post) => post.id === String(rows[1]._id)).isAnonymous, true);
  assert.ok(!result.posts.some((post) => [String(rows[2]._id), String(rows[3]._id)].includes(post.id)));
});

test("concurrent membership removal blocks a waiting message and clears access", async () => {
  const session = await mongoose.startSession();
  let writing;
  try {
    session.startTransaction();
    await Application.updateOne({ study: studyId, applicant: member }, { $set: { status: "REMOVED" } }, { session });
    await Study.updateOne({ _id: studyId }, { $inc: { currentMembers: -1 } }, { session });
    writing = hub.sendHubMessage(studyId, member, "차단되어야 하는 메시지").then(() => false, () => true);
    await session.commitTransaction();
    assert.equal(await writing, true);
    assert.equal(await StudyMessage.countDocuments({ study: studyId, content: "차단되어야 하는 메시지" }), 0);
    currentUser = member;
    assert.equal((await route.GET(request(), context())).status, 403);
  } finally { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); }
});

test("member removal clears attendance and excludes the user from their study list", async () => {
  await Application.updateOne({ study: studyId, applicant: pending }, { $set: { status: "APPROVED" } });
  await Study.updateOne({ _id: studyId }, { $inc: { currentMembers: 1 } });
  await hub.checkHubAttendance(studyId, pending);
  const application = await Application.findOne({ study: studyId, applicant: pending });
  currentUser = owner;
  await studyActions.removeStudyMemberAction(studyId, String(application._id));
  assert.equal(await StudyAttendance.countDocuments({ study: studyId, user: pending }), 0);
  assert.equal((await studies.getMyStudyGroups(pending)).length, 0);
  assert.equal(await hub.getHubMessages(studyId, pending), null);
});

test("deleting a study also deletes chat, notices and attendance", async () => {
  currentUser = owner;
  await hub.createHubNotice(studyId, owner, "삭제될 공지");
  await hub.checkHubAttendance(studyId, owner);
  await assert.rejects(studyActions.deleteStudyAction(studyId), /REDIRECT:\/studies/);
  assert.equal(await StudyMessage.countDocuments({ study: studyId }), 0);
  assert.equal(await StudyChannel.countDocuments({ study: studyId }), 0);
  assert.equal(await StudyNotice.countDocuments({ study: studyId }), 0);
  assert.equal(await StudyAttendance.countDocuments({ study: studyId }), 0);
  assert.equal(await Study.findById(studyId), null);
});
