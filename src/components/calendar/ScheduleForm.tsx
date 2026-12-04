"use client";

import { useActionState } from "react";
import { saveScheduleAction, deleteScheduleAction } from "@/app/actions/schedules";
import { localDateTime } from "@/lib/calendar-dates";
import type { CalendarEvent, CalendarStudy } from "@/lib/schedule-types";
import type { ScheduleActionState } from "@/lib/schedule-validation";

export function ScheduleForm({ studies, event, day }: { studies: CalendarStudy[]; event?: CalendarEvent; day: string }) {
  const [state, action, pending] = useActionState(saveScheduleAction.bind(null, event?.id), {} as ScheduleActionState);
  const [deleted, remove, deleting] = useActionState(deleteScheduleAction.bind(null, event?.id ?? ""), {} as ScheduleActionState);
  const values = state.values;
  const options = studies.filter((study) => study.canManage);
  if (deleted.success) return <p role="status">일정을 삭제했습니다.</p>;
  if (!options.length) return <p>그룹장인 스터디가 있어야 일정을 등록할 수 있습니다.</p>;
  return <>
    <form action={action} className="entry-form">
      {state.error && <p role="alert">{state.error}</p>}
      {state.success && <p role="status">일정을 저장했습니다.</p>}
      <label>스터디{event ? <><input type="hidden" name="studyId" value={event.studyId} /><span>{event.studyTitle}</span></> : <select name="studyId" defaultValue={values?.studyId ?? options[0].id}>{options.map((study) => <option key={study.id} value={study.id}>{study.title}</option>)}</select>}</label>
      <label>일정 제목<input name="title" maxLength={100} required defaultValue={values?.title ?? event?.title ?? ""} /></label>
      <label>시작 (한국 시간)<input name="start" type="datetime-local" required defaultValue={values?.start ?? (event ? localDateTime(event.start) : `${day}T19:00`)} /></label>
      <label>종료 (한국 시간)<input name="end" type="datetime-local" required defaultValue={values?.end ?? (event ? localDateTime(event.end) : `${day}T20:00`)} /></label>
      <label>장소<input name="location" maxLength={200} defaultValue={values?.location ?? event?.location ?? ""} placeholder="강의실 또는 온라인 모임 장소" /></label>
      <label>설명<textarea name="description" rows={3} maxLength={1000} defaultValue={values?.description ?? event?.description ?? ""} /></label>
      <button className="button button--primary" disabled={pending || deleting}>{pending ? "저장 중…" : event ? "변경사항 저장" : "일정 등록"}</button>
    </form>
    {event && <form action={remove} onSubmit={(submission) => { if (!window.confirm("이 일정을 삭제할까요?")) submission.preventDefault(); }}>
      {deleted.error && <p role="alert">{deleted.error}</p>}
      <button className="button button--ghost" disabled={pending || deleting}>{deleting ? "삭제 중…" : "일정 삭제"}</button>
    </form>}
  </>;
}
