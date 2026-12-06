"use client";
import { useEffect, useState } from "react";
type Status = { configured: boolean; status: string; pending: number; failed: number };
const labels: Record<string, string> = { ACTIVE: "연결됨", CONNECTING: "연결 처리 중", FAILED: "연결 실패", DISCONNECTED: "연결 안 됨" };
export function GoogleCalendarSync({ studyId }: { studyId: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  async function load() {
    const response = await fetch(`/api/calendar/google?studyId=${studyId}`, { cache: "no-store" });
    if (!response.ok) throw new Error(); setStatus(await response.json());
  }
  useEffect(() => { let cancelled = false;
    fetch(`/api/calendar/google?studyId=${studyId}`, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error(); const data = await response.json(); if (!cancelled) setStatus(data);
    }).catch(() => { if (!cancelled) setMessage("연결 상태를 불러오지 못했습니다."); });
    return () => { cancelled = true; };
  }, [studyId]);
  async function act(action: string) {
    if (action === "disconnect" && !window.confirm("자동 동기화를 중지합니다. Google의 기존 캘린더·일정·공유 권한은 남습니다. 계속할까요?")) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/calendar/google", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, studyId }) });
      const data = await response.json(); if (!response.ok) throw new Error();
      if (data.url) { window.location.assign(data.url); return; }
      await load(); setMessage(action === "disconnect" ? "연결을 해제했습니다. Google에서 공유 권한과 기존 복사본을 직접 정리해 주세요." : "전송을 시도했습니다. 남은 대기·실패 건수를 확인해 주세요.");
    } catch { setMessage("요청을 완료하지 못했습니다. 권한과 연결 상태를 확인하고 잠시 후 다시 시도해 주세요."); }
    finally { setBusy(false); }
  }
  return <section aria-label="팀 Google Calendar 연결" style={{ border: "1px solid #ddd", borderRadius: 16, padding: 20, marginBottom: 20 }}>
    <h2>이 스터디의 Google Calendar</h2>
    <p>그룹장이 선택한 스터디 한 개만 비공개 보조 캘린더에 연결합니다. MajorMate에서 등록·수정·삭제한 일정이 Google로 전달되며, Google에서 수정한 내용은 가져오지 않습니다.</p>
    <p>공유는 Google Calendar 설정에서 승인된 팀원에게 <strong>일정 세부정보 보기</strong> 권한으로 직접 설정하세요. 팀원 탈퇴·강퇴 시 그룹장이 Google 공유 권한을 직접 회수해야 합니다.</p>
    <p>연결 해제 후에도 Google의 기존 캘린더·일정·공유 권한과 별도 복사본은 남습니다. Google에서 직접 삭제·정리하세요. 등록·수정·삭제 후에는 상태 새로고침으로 전송 결과를 확인하세요. 연결 중에는 스터디를 삭제할 수 없습니다. 연결 처리가 중단되면 2분 후 연결 해제로 초기화할 수 있습니다.</p>
    {status ? <><p role="status">{!status.configured ? "자동 연결 미설정 — 기존 .ics 내보내기와 Google 복사는 계속 사용할 수 있습니다." : `연결 상태: ${labels[status.status] ?? "확인 필요"} · 전송 대기 ${status.pending}건 · 실패 ${status.failed}건`}</p>
      {status.configured && <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {["DISCONNECTED", "FAILED"].includes(status.status) && <button disabled={busy} onClick={() => act("connect")}>이 스터디 연결하기</button>}
        {status.status === "ACTIVE" && <button disabled={busy} onClick={() => act("retry")}>대기·실패 전송 재시도 (최대 5건)</button>}
        {status.status !== "DISCONNECTED" && <button disabled={busy} onClick={() => act("disconnect")}>연결 해제</button>}
        <button disabled={busy} onClick={() => { load().catch(() => setMessage("상태를 불러오지 못했습니다.")); }}>상태 새로고침</button>
      </div>}</> : <p>연결 상태 확인 중…</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
