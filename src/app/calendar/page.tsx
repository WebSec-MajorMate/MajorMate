import { GoogleCalendarSync } from "@/components/calendar/GoogleCalendarSync";
import Link from "next/link";
import { auth } from "@/auth";
import { AuthSetupNotice } from "@/components/auth/AuthSetupNotice";
import { SiteFrame } from "@/components/layout/SiteChrome";
import { ScheduleForm } from "@/components/calendar/ScheduleForm";
import { isAuthConfigured } from "@/lib/auth-config";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { calendarEvents, calendarStudies, ScheduleError } from "@/lib/schedules";
import { calendarRange, isCalendarDay, seoulDay, shiftDay } from "@/lib/calendar-dates";
import { googleCalendarLink } from "@/lib/calendar-export";
import { scheduleIdSchema } from "@/lib/schedule-validation";
import styles from "./calendar.module.css";

export const instant = false;
const clock = (value: string) => new Date(value).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit" });

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  if (!isAuthConfigured()) return <AuthSetupNotice />;
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=%2Fcalendar");
  const query = await searchParams;
  const today = seoulDay();
  const day = isCalendarDay(query.day) ? query.day : today;
  const view = query.view === "week" ? "week" : "month";
  const studyId = scheduleIdSchema.safeParse(query.studyId).success ? query.studyId as string : undefined;
  const range = calendarRange(day, view);
  const [studyResult, eventResult] = await Promise.allSettled([
    calendarStudies(session.user.id),
    calendarEvents(session.user.id, new Date(`${range.start}T00:00:00+09:00`), new Date(`${range.end}T00:00:00+09:00`), studyId),
  ]);
  const studies = studyResult.status === "fulfilled" ? studyResult.value : [];
  const events = eventResult.status === "fulfilled" ? eventResult.value : [];
  const eventError = eventResult.status === "rejected"
    ? (eventResult.reason instanceof ScheduleError ? eventResult.reason.message : "일정을 불러오지 못했습니다.")
    : null;
  const selected = events.find((event) => event.id === query.event);
  function url(next: { day?: string; view?: string; event?: string } = {}) {
    const params = new URLSearchParams({ day: next.day ?? day, view: next.view ?? view });
    if (studyId) params.set("studyId", studyId);
    if (next.event) params.set("event", next.event);
    return `/calendar?${params}`;
  }
  const exportParams = new URLSearchParams({ day, view });
  if (studyId) exportParams.set("studyId", studyId);
  return <SiteFrame user={session.user}>
    <main className={`page-wrap ${styles.page}`}>
      <header className={styles.intro}><div><span className={styles.eyebrow}>STUDY CALENDAR</span><h1>함께할 시간을<br /><em>한눈에.</em></h1><p>내가 만든 스터디와 참여가 승인된 스터디의 일정을 확인하세요.</p></div><a className="button button--outline" href={`/api/calendar/export?${exportParams}`}>현재 일정 내보내기 (.ics)</a></header>
      {query.google === "failed" && <p role="alert">Google 연결을 완료하지 못했습니다. 그룹장 권한과 연결 설정을 확인해 주세요.</p>}
      {query.google === "disconnect-required" && <p role="alert">스터디를 삭제하려면 Google Calendar 연결을 먼저 해제해 주세요. 기존 Google 복사본은 직접 정리해야 합니다.</p>}
      {query.google === "connected" && <p role="status">Google 연결을 완료했습니다. 전송 대기·실패 건수를 확인해 주세요.</p>}
      {studyId && studies.some((study) => study.id === studyId && study.canManage) && <GoogleCalendarSync key={studyId} studyId={studyId} />}
      {!studyId && studies.some((study) => study.canManage) && <p>팀 Google Calendar 연결은 아래 필터에서 그룹장인 스터디 하나를 선택한 뒤 이용하세요.</p>}
      {eventError && <p className={styles.error} role="alert">{eventError} <Link href={url()}>다시 시도</Link></p>}
      {studyResult.status === "rejected" && <p className={styles.error} role="alert">스터디 목록을 불러오지 못했습니다. <Link href={url()}>다시 시도</Link></p>}
      <div className={styles.layout}>
        <section className={styles.calendar} aria-label="스터디 일정 캘린더">
          <div className={styles.toolbar}><div className={styles.period}><Link href={url({ day: range.previous })} aria-label="이전 기간">←</Link><h2>{view === "month" ? `${day.slice(0, 4)}년 ${Number(day.slice(5, 7))}월` : `${range.start} ~ ${shiftDay(range.end, -1)}`}</h2><Link href={url({ day: range.next })} aria-label="다음 기간">→</Link></div><nav className={styles.switcher}><Link href={url({ day: today })}>오늘</Link><Link aria-current={view === "month" ? "page" : undefined} href={url({ view: "month" })}>월</Link><Link aria-current={view === "week" ? "page" : undefined} href={url({ view: "week" })}>주</Link></nav></div>
          <form className={styles.filter} action="/calendar"><input type="hidden" name="day" value={day} /><input type="hidden" name="view" value={view} /><label>스터디 <select name="studyId" defaultValue={studyId ?? ""}><option value="">모든 참여 스터디</option>{studies.map((study) => <option key={study.id} value={study.id}>{study.title}</option>)}</select></label><button type="submit">적용</button></form>
          <div className={styles.scroll}><div className={styles.weekdays}>{["일", "월", "화", "수", "목", "금", "토"].map((name) => <span key={name}>{name}</span>)}</div><div className={`${styles.grid} ${view === "week" ? styles.week : ""}`}>
            {range.days.map((date) => {
              const daily = events.filter((event) => event.start < new Date(`${shiftDay(date, 1)}T00:00:00+09:00`).toISOString() && event.end > new Date(`${date}T00:00:00+09:00`).toISOString());
              return <div key={date} className={`${styles.cell} ${date.slice(0, 7) !== day.slice(0, 7) ? styles.muted : ""}`}><Link className={`${styles.date} ${date === today ? styles.today : ""}`} href={url({ day: date })} aria-label={`${date} 선택`}>{Number(date.slice(8))}</Link>{daily.map((event) => <Link className={styles.event} key={event.id} href={url({ event: event.id })} aria-current={selected?.id === event.id ? "true" : undefined}><small>{clock(event.start)}</small><span>{event.title}</span><small>{event.studyTitle}</small></Link>)}</div>;
            })}
          </div></div>
          {eventResult.status === "fulfilled" && events.length === 0 && <p className={styles.empty}>이 기간에 등록된 일정이 없습니다.</p>}
        </section>
        <aside className={styles.panel}>
          {selected ? <><span className={styles.eyebrow}>SCHEDULE DETAILS</span><h2>{selected.title}</h2><p className={styles.study}>{selected.studyTitle}</p><dl className={styles.details}><dt>시간</dt><dd>{seoulDay(new Date(selected.start))} {clock(selected.start)}<br />~ {seoulDay(new Date(selected.end))} {clock(selected.end)}</dd><dt>장소</dt><dd>{selected.location || "미정"}</dd></dl><p className={styles.description}>{selected.description || "등록된 설명이 없습니다."}</p><div className={styles.exports}><a href={googleCalendarLink(selected)} target="_blank" rel="noopener noreferrer">Google Calendar에 복사 ↗</a><a href={`/api/calendar/export?${exportParams}&eventId=${selected.id}`}>일정 파일 받기</a></div><p className={styles.hint}>복사한 일정은 자동 동기화되지 않습니다.</p><Link href={url()}>← 일정 선택 해제</Link>{selected.canManage && <section className={styles.editor}><h3>일정 수정</h3><ScheduleForm key={selected.id} studies={studies} event={selected} day={day} /></section>}</> : <><span className={styles.eyebrow}>MAKE TIME TOGETHER</span><h2>새 일정 등록</h2><p className={styles.hint}>그룹장만 일정을 등록·수정·삭제할 수 있습니다. 모든 시간은 한국 시간 기준입니다.</p>{studyResult.status === "fulfilled" && <ScheduleForm studies={studies} day={day} />}{!studies.length && studyResult.status === "fulfilled" && <Link href="/studies">참여할 스터디 찾아보기 →</Link>}</>}
        </aside>
      </div>
    </main>
  </SiteFrame>;
}
