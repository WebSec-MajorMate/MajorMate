"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { checkStudyAttendanceAction, createStudyNoticeAction, deleteStudyNoticeAction } from "@/app/actions/study-hub";
import styles from "./StudyHub.module.css";

export function AttendanceButton({ studyId, checkedToday }: { studyId: string; checkedToday: boolean }) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  async function check() {
    setPending(true);
    try { const result = await checkStudyAttendanceAction(studyId); setMessage(result.message); if (result.ok) router.refresh(); }
    catch { setMessage("출석을 기록하지 못했습니다. 다시 시도해 주세요."); }
    finally { setPending(false); }
  }
  return <div className={styles.attendanceAction}><button type="button" className={`button ${checkedToday ? "button--ghost" : "button--primary"}`} onClick={() => void check()} disabled={pending || checkedToday}>{checkedToday ? "오늘 출석 완료" : pending ? "기록 중…" : "오늘 출석하기"}</button>{message && <p role="status">{message}</p>}</div>;
}

export function NoticeForm({ studyId }: { studyId: string }) {
  const [content, setContent] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !content.trim()) return;
    setPending(true);
    try {
      const data = new FormData(); data.set("content", content);
      const result = await createStudyNoticeAction(studyId, data);
      setMessage(result.message);
      if (result.ok) { setContent(""); router.refresh(); }
    } catch { setMessage("공지를 등록하지 못했습니다. 다시 시도해 주세요."); }
    finally { setPending(false); }
  }
  return <form className={styles.noticeForm} onSubmit={submit}><label htmlFor="study-notice">그룹장 공지 작성</label><textarea id="study-notice" value={content} onChange={(event) => setContent(event.target.value)} rows={3} maxLength={1000} placeholder="멤버들에게 알릴 내용을 적어 주세요." required /><div><button className="button button--primary" type="submit" disabled={pending || !content.trim()}>{pending ? "등록 중…" : "공지 등록"}</button>{message && <span role="status">{message}</span>}</div></form>;
}

export function DeleteNoticeButton({ studyId, noticeId }: { studyId: string; noticeId: string }) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  async function remove() {
    if (!window.confirm("이 공지를 삭제할까요?")) return;
    setPending(true);
    try { const result = await deleteStudyNoticeAction(studyId, noticeId); setMessage(result.message); if (result.ok) router.refresh(); }
    catch { setMessage("공지를 삭제하지 못했습니다."); }
    finally { setPending(false); }
  }
  return <span><button className={styles.delete} type="button" onClick={() => void remove()} disabled={pending}>삭제</button>{message && <small role="status">{message}</small>}</span>;
}
