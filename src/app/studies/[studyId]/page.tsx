import Link from "next/link";
import { auth } from "@/auth";
import { cancelStudyApplicationAction, deleteStudyAction, leaveStudyAction, setStudyStatusAction } from "@/app/actions/studies";
import { AuthSetupNotice } from "@/components/auth/AuthSetupNotice";
import { SiteFrame } from "@/components/layout/SiteChrome";
import { ApplyStudyForm } from "@/components/studies/ApplyStudyForm";
import { ConfirmSubmitButton } from "@/components/studies/ConfirmSubmitButton";
import { meetingTypeLabelForDisplay } from "@/components/studies/StudyCard";
import { ScrapButton } from "@/components/community/ScrapButton";
import { StudyChat } from "@/components/studies/StudyChat";
import { AttendanceButton, DeleteNoticeButton, NoticeForm } from "@/components/studies/StudyHubControls";
import styles from "@/components/studies/StudyHub.module.css";
import { isAuthConfigured } from "@/lib/auth-config";
import { getStudyApplicationStatus, getStudyById, getStudyMembers } from "@/lib/studies";
import { hasScrap } from "@/lib/community";
import { getHubMessages, getHubOverview } from "@/lib/study-hub";
import { hubIdSchema } from "@/lib/study-hub-types";
import { notFound } from "next/navigation";
import { connection } from "next/server";

export const instant = false;

type StudyDetailPageProps = {
  params: Promise<{ studyId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function applicationStatusLabel(status: string) {
  if (status === "APPROVED") return "참여가 승인되었습니다.";
  if (status === "REJECTED") return "참여 신청이 거절되었습니다.";
  if (status === "REMOVED") return "이 스터디에서 제외되어 다시 신청할 수 없습니다.";
  return "참여 신청을 검토 중입니다.";
}

function seoulTime(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export default async function StudyDetailPage({ params, searchParams }: StudyDetailPageProps) {
  await connection();
  if (!isAuthConfigured()) return <AuthSetupNotice />;
  const { studyId } = await params;
  const query = await searchParams;
  const rawTab = query.tab;
  const tab = rawTab === "members" || rawTab === "chat" || rawTab === "board" ? rawTab : "intro";
  const noticeBefore = hubIdSchema.safeParse(query.noticeBefore).success ? query.noticeBefore as string : undefined;
  const [session, study] = await Promise.all([auth(), getStudyById(studyId)]);
  if (!study) notFound();

  const user = session?.user ?? null;
  const isOwner = user?.id === study.owner.id;
  const [applicationStatus, isScrapped] = await Promise.all([
    user && !isOwner ? getStudyApplicationStatus(study.id, user.id) : Promise.resolve(null),
    user ? hasScrap(user.id, "STUDY", study.id) : Promise.resolve(false),
  ]);
  const isMember = applicationStatus === "APPROVED";
  const isClosed = study.status === "CLOSED";
  const isFull = study.currentMembers >= study.maxMembers;
  // 멤버 목록은 그룹장/승인된 멤버만 조회할 수 있다. (서버에서 세션 기준으로 재검증)
  const canEnter = Boolean(user && (isOwner || isMember));
  const [members, hub, chat] = await Promise.all([
    tab === "members" && user && canEnter ? getStudyMembers(study.id, user.id) : Promise.resolve(null),
    (tab === "members" || tab === "board") && user && canEnter ? getHubOverview(study.id, user.id, tab === "board" ? noticeBefore : undefined) : Promise.resolve(null),
    tab === "chat" && user && canEnter ? getHubMessages(study.id, user.id) : Promise.resolve(null),
  ]);
  const ownAttendance = hub?.attendance.find((record) => record.userId === user?.id);

  return <SiteFrame user={user}>
    <main className="page-wrap narrow-page">
      <Link className="back-link" href="/studies">← 스터디 목록</Link>
      <section className="study-detail-card">
        <div className="study-detail-top"><div><span className="study-subject">{study.category} · {study.subject}</span><h1>{study.title}</h1><p>그룹장 <Link className={styles.profileLink} href={`/users/${study.owner.id}`}>{study.owner.nickname}</Link> · {study.owner.major} {study.owner.grade}학년</p></div><span className={`status status--${isClosed ? "closed" : "good"}`}>{isClosed ? "모집 마감" : "모집 중"}</span></div>
        <nav className="tag-row" aria-label="스터디 상세 탭">
          <Link className={`button ${tab === "intro" ? "button--primary" : "button--outline"}`} href={`/studies/${study.id}`} aria-current={tab === "intro" ? "page" : undefined}>소개</Link>
          <Link className={`button ${tab === "members" ? "button--primary" : "button--outline"}`} href={`/studies/${study.id}?tab=members`} aria-current={tab === "members" ? "page" : undefined}>멤버 {study.currentMembers}</Link>
          <Link className={`button ${tab === "chat" ? "button--primary" : "button--outline"}`} href={`/studies/${study.id}?tab=chat`} aria-current={tab === "chat" ? "page" : undefined}>대화</Link>
          <Link className={`button ${tab === "board" ? "button--primary" : "button--outline"}`} href={`/studies/${study.id}?tab=board`} aria-current={tab === "board" ? "page" : undefined}>공지·일정</Link>
        </nav>
        {tab === "intro" ? <>
          <p className="study-detail-description">{study.description}</p>
          <div className="study-detail-grid"><div><small>모임 요일</small><b>{study.meetingDays.join(" · ")}</b></div><div><small>모임 시간</small><b>{study.meetingTime}</b></div><div><small>진행 방식</small><b>{meetingTypeLabelForDisplay(study.meetingType)}</b></div><div><small>참여 인원</small><b>{study.currentMembers} / {study.maxMembers}명</b></div></div>
          <div className="study-scrap-row"><span>관심 있는 모집글을 스크랩해 두세요.</span><ScrapButton userId={user?.id ?? null} targetType="STUDY" targetId={study.id} isScrapped={isScrapped} returnTo={`/studies/${study.id}`} /></div>
        </> : tab === "members" && members && hub ? <>
          <div className={styles.attendance}><div><strong>오늘도 함께 공부해요 🔥</strong><p className={styles.hint}>한국 시간 기준 하루 한 번 직접 출석해요. 하루를 건너뛰면 연속 기록이 다시 시작됩니다.</p></div><AttendanceButton studyId={study.id} checkedToday={ownAttendance?.checkedToday ?? false} /></div>
          <div className="applications-card">{members.map((member) => {
            const attendance = hub.attendance.find((record) => record.userId === member.userId);
            return <article className="application-review" key={member.userId}><div className="applicant-summary"><span className="avatar">{member.nickname.slice(0, 1)}</span><div className={styles.memberName}><Link href={`/users/${member.userId}`}>{member.nickname}</Link><small>{member.major} · {member.grade}학년</small></div><span className={styles.streak}>🔥 연속 {attendance?.streak ?? 0}일</span><span className={`status status--${member.isOwner ? "wait" : "good"}`}>{member.isOwner ? "그룹장" : "멤버"}</span></div></article>;
          })}</div>
        </> : tab === "chat" && chat && user ? <StudyChat studyId={study.id} viewerId={user.id} initial={chat} />
        : tab === "board" && hub ? <div className={styles.board}>
          <section><div className={styles.boardHead}><div><h2>그룹장 공지</h2><p className={styles.hint}>공지는 최신순으로 한 번에 50개씩 보여드려요.</p></div></div>
            {isOwner && <NoticeForm studyId={study.id} />}
            {hub.notices.length ? <ul className={styles.noticeList}>{hub.notices.map((notice) => <li className={styles.notice} key={notice.id}><p>{notice.content}</p><div className={styles.noticeMeta}><time dateTime={notice.createdAt}>{seoulTime(notice.createdAt)}</time>{isOwner && <DeleteNoticeButton studyId={study.id} noticeId={notice.id} />}</div></li>)}</ul> : <p className="panel-copy">아직 등록된 공지가 없어요.</p>}
            {(noticeBefore || hub.nextNoticeBefore) && <nav className={styles.noticePaging} aria-label="공지 페이지">{noticeBefore && <Link href={`/studies/${study.id}?tab=board`}>← 최신 공지</Link>}{hub.nextNoticeBefore && <Link href={`/studies/${study.id}?tab=board&noticeBefore=${hub.nextNoticeBefore}`}>이전 공지 →</Link>}</nav>}
          </section>
          <section><div className={styles.boardHead}><div><h2>다가오는 스터디 일정</h2><p className={styles.hint}>한국 시간 기준 · 일정은 그룹장이 캘린더에서 관리해요.</p></div><Link className="button button--outline" href={`/calendar?studyId=${study.id}`}>캘린더 보기</Link></div>
            {hub.schedules.length ? <ul className={styles.scheduleList}>{hub.schedules.map((schedule) => <li className={styles.schedule} key={schedule.id}><b>{schedule.title}</b><p>{seoulTime(schedule.start)} ~ {seoulTime(schedule.end)}</p><p>장소 · {schedule.location || "미정"}</p><Link className={styles.profileLink} href={`/calendar?studyId=${study.id}&event=${schedule.id}&day=${new Date(new Date(schedule.start).getTime() + 9 * 3600000).toISOString().slice(0, 10)}`}>일정 자세히 보기 →</Link></li>)}</ul> : <p className="panel-copy">다가오는 일정이 없어요.</p>}
          </section>
        </div> : <div className="empty-state"><b>참여 멤버에게만 공개돼요</b><p>스터디 참여가 승인되면 멤버, 대화, 공지와 일정을 확인할 수 있습니다.</p>{!user && <Link className="button button--outline" href={`/login?callbackUrl=${encodeURIComponent(`/studies/${study.id}?tab=${tab}`)}`}>로그인</Link>}</div>}
      </section>
      <section className="study-action-card">
        {canEnter && isClosed && <p><Link className="button button--primary" href={`/studies/${study.id}/room`}>스터디 그룹방 입장 →</Link></p>}
        {isOwner ? <>
          <h2>내가 만든 스터디입니다</h2><p>참여 신청을 검토하고 모집글과 구성원을 관리할 수 있어요.</p>
          <div className="tag-row">
            <Link className="button button--primary" href={`/studies/${study.id}/manage`}>신청·멤버 관리</Link>
            <Link className="button button--outline" href={`/studies/${study.id}/edit`}>모집글 수정</Link>
            {isClosed ? (isFull ? null : <form action={setStudyStatusAction.bind(null, study.id, "RECRUITING")}><button className="button button--ghost" type="submit">모집 재개</button></form>) : <form action={setStudyStatusAction.bind(null, study.id, "CLOSED")}><button className="button button--ghost" type="submit">모집 마감</button></form>}
            <form action={deleteStudyAction.bind(null, study.id)}><ConfirmSubmitButton className="button button--ghost" confirmMessage="스터디를 삭제하면 신청 내역, 일정, 대화, 공지와 출석 기록이 모두 삭제되며 되돌릴 수 없습니다. 삭제할까요?">스터디 삭제</ConfirmSubmitButton></form>
          </div>
        </> : !user ? <><h2>참여하려면 로그인이 필요해요</h2><p>로그인 후 스터디 참여 신청을 보낼 수 있습니다.</p><Link className="button button--primary" href={`/login?callbackUrl=${encodeURIComponent(`/studies/${study.id}`)}`}>로그인하고 신청하기</Link></>
        : isMember ? <><h2>{applicationStatusLabel("APPROVED")}</h2><p>멤버들과 대화하고 공지와 일정을 확인해 보세요.</p><form action={leaveStudyAction.bind(null, study.id)}><ConfirmSubmitButton className="button button--ghost" confirmMessage="스터디에서 탈퇴하면 출석 기록이 삭제됩니다. 탈퇴할까요?">스터디 탈퇴</ConfirmSubmitButton></form></>
        : applicationStatus === "PENDING" ? <><h2>{applicationStatusLabel("PENDING")}</h2><p>신청 상태는 MY 페이지와 이 화면에서 확인할 수 있습니다.</p><form action={cancelStudyApplicationAction.bind(null, study.id)}><ConfirmSubmitButton className="button button--ghost" confirmMessage="참여 신청을 취소할까요?">신청 취소</ConfirmSubmitButton></form></>
        : applicationStatus ? <><h2>{applicationStatusLabel(applicationStatus)}</h2><p>다른 스터디를 둘러보거나 새로운 스터디를 만들어 보세요.</p></>
        : isClosed ? <><h2>모집이 마감된 스터디입니다</h2><p>다른 스터디를 둘러보거나 새로운 스터디를 만들어 보세요.</p></>
        : <><h2>이 스터디에 참여할까요?</h2><p>신청 메시지는 그룹장에게만 전달됩니다.</p><ApplyStudyForm studyId={study.id} /></>}
      </section>
    </main>
  </SiteFrame>;
}
