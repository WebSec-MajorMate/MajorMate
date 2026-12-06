import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { AuthSetupNotice } from "@/components/auth/AuthSetupNotice";
import { SiteFrame } from "@/components/layout/SiteChrome";
import { StudyChat } from "@/components/studies/StudyChat";
import { CreateChannelForm } from "@/components/studies/CreateChannelForm";
import { AttendanceButton, DeleteNoticeButton, NoticeForm } from "@/components/studies/StudyHubControls";
import { isAuthConfigured } from "@/lib/auth-config";
import { getStudyById, getStudyMembers, getStudyViewerRole } from "@/lib/studies";
import { getHubChannels, getHubMessages, getHubOverview } from "@/lib/study-hub";
import { hubIdSchema } from "@/lib/study-hub-types";
import styles from "./room.module.css";

export const instant = false;
const time = (value: string) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

export default async function StudyRoomPage({ params, searchParams }: { params: Promise<{ studyId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  if (!isAuthConfigured()) return <AuthSetupNotice />;
  const { studyId } = await params;
  if (!hubIdSchema.safeParse(studyId).success) notFound();
  const session = await auth();
  if (!session?.user?.id) redirect(`/login?callbackUrl=${encodeURIComponent(`/studies/${studyId}/room`)}`);
  const [study, role, query] = await Promise.all([getStudyById(studyId), getStudyViewerRole(studyId, session.user.id), searchParams]);
  if (!study) notFound();
  if (role === "NONE") notFound();
  if (study.status !== "CLOSED") redirect(`/studies/${studyId}`);
  const notices = query.view === "board";
  const schedules = query.view === "schedule";
  const board = notices || schedules;
  const channelId = typeof query.channel === "string" ? query.channel : undefined;
  if (channelId && !hubIdSchema.safeParse(channelId).success) notFound();
  const before = typeof query.noticeBefore === "string" && hubIdSchema.safeParse(query.noticeBefore).success ? query.noticeBefore : undefined;
  const [members, channels, hub] = await Promise.all([getStudyMembers(studyId, session.user.id), getHubChannels(studyId, session.user.id), getHubOverview(studyId, session.user.id, notices ? before : undefined)]);
  if (!members || !channels || !hub) notFound();
  const selectedChannel = channelId ? channels.find((channel) => channel.id === channelId) : undefined;
  if (channelId && !selectedChannel) notFound();
  const chat = board ? null : await getHubMessages(studyId, session.user.id, undefined, channelId);
  if (!board && !chat) notFound();
  const own = hub.attendance.find((item) => item.userId === session.user.id);
  const room = `/studies/${studyId}/room`;
  return <SiteFrame user={session.user}><main className={styles.page}>
    <Link href="/my/studies" className={styles.back}>← 내 스터디</Link>
    <div className={styles.shell}>
      <aside className={styles.sidebar} aria-label="스터디 메뉴">
        <div className={styles.identity}><span className={styles.mark}>{study.title.slice(0, 1)}</span><div><small>STUDY GROUP</small><h1>{study.title}</h1></div></div>
        <p className={styles.sideLabel}>스터디 공간</p>
        <Link className={`${styles.navItem} ${notices ? styles.active : ""}`} href={`${room}?view=board`}>▤ <span>공지</span></Link>
        <Link className={`${styles.navItem} ${schedules ? styles.active : ""}`} href={`${room}?view=schedule`}>▦ <span>일정</span></Link>
        <p className={styles.sideLabel}>채팅 채널</p>
        <Link className={`${styles.navItem} ${!board && !channelId ? styles.active : ""}`} href={room}># <span>일반</span></Link>
        {channels.map((channel) => <Link className={`${styles.navItem} ${!board && channelId === channel.id ? styles.active : ""}`} key={channel.id} href={`${room}?channel=${channel.id}`}># <span>{channel.name}</span></Link>)}
        {role === "OWNER" && <CreateChannelForm studyId={studyId} />}
        <div className={styles.sideFooter}><Link href={`/studies/${studyId}`}>모집글 보기 ↗</Link>{role === "OWNER" && <Link href={`/studies/${studyId}/manage`}>멤버 관리 ↗</Link>}</div>
      </aside>
      <section className={styles.content} aria-label={notices ? "공지" : schedules ? "일정" : "채팅 채널"}>
        <div className={styles.contentHead}><span>{board ? "▤" : "#"}</span><div><strong>{notices ? "공지" : schedules ? "일정" : selectedChannel?.name ?? "일반"}</strong><small>{board ? "그룹의 소식과 함께할 시간" : "우리 스터디의 대화 공간"}</small></div></div>
        <div className={styles.contentBody}>{board ? <div className={styles.board}>
          {notices && <section><div className={styles.sectionHeading}><div><span>ANNOUNCEMENTS</span><h2>그룹장 공지</h2></div></div>{role === "OWNER" && <NoticeForm studyId={studyId} />}
            {hub.notices.length ? <ul className={styles.list}>{hub.notices.map((notice) => <li className={styles.notice} key={notice.id}><p>{notice.content}</p><div><time dateTime={notice.createdAt}>{time(notice.createdAt)}</time>{role === "OWNER" && <DeleteNoticeButton studyId={studyId} noticeId={notice.id} />}</div></li>)}</ul> : <p className={styles.empty}>아직 등록된 공지가 없어요.</p>}
            {(before || hub.nextNoticeBefore) && <nav className={styles.paging}>{before && <Link href={`${room}?view=board`}>← 최신 공지</Link>}{hub.nextNoticeBefore && <Link href={`${room}?view=board&noticeBefore=${hub.nextNoticeBefore}`}>이전 공지 →</Link>}</nav>}
          </section>}
          {schedules && <section><div className={styles.sectionHeading}><div><span>UPCOMING</span><h2>다가오는 일정</h2></div><Link href={`/calendar?studyId=${studyId}`}>캘린더 보기 →</Link></div>
            {hub.schedules.length ? <ul className={styles.list}>{hub.schedules.map((schedule) => <li className={styles.schedule} key={schedule.id}><b>{schedule.title}</b><p>{time(schedule.start)} ~ {time(schedule.end)}</p><p>장소 · {schedule.location || "미정"}</p><Link href={`/calendar?studyId=${studyId}&event=${schedule.id}&day=${new Date(new Date(schedule.start).getTime() + 9 * 3600000).toISOString().slice(0, 10)}`}>자세히 보기 →</Link></li>)}</ul> : <p className={styles.empty}>다가오는 일정이 없어요. {role === "OWNER" && "캘린더에서 일정을 등록해 주세요."}</p>}
          </section>}
        </div> : chat && <StudyChat key={channelId ?? "general"} studyId={studyId} viewerId={session.user.id} initial={chat} channelId={channelId} channelName={selectedChannel?.name ?? "일반"} />}</div>
      </section>
      <aside className={styles.members} aria-label="스터디 멤버 목록"><div className={styles.memberHead}><div><span>MEMBERS</span><h2>함께하는 멤버</h2></div><b>{members.length}</b></div>
        <div className={styles.checkin}><strong>오늘의 출석 🔥</strong><p>한국 시간 기준 하루 한 번 체크해요.</p><AttendanceButton studyId={studyId} checkedToday={own?.checkedToday ?? false} /></div>
        <ul className={styles.memberList}>{members.map((member) => { const attendance = hub.attendance.find((record) => record.userId === member.userId); return <li key={member.userId}><span className={styles.avatar}>{member.nickname.slice(0, 1)}</span><div><Link href={`/users/${member.userId}`}>{member.nickname}</Link><small>{member.isOwner ? "그룹장" : "멤버"} · 연속 {attendance?.streak ?? 0}일</small></div></li>; })}</ul>
      </aside>
    </div>
  </main></SiteFrame>;
}
