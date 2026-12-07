"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { sendStudyMessageAction } from "@/app/actions/study-hub";
import type { HubMessage, HubMessagePage } from "@/lib/study-hub-types";
import { MAX_STUDY_ATTACHMENT_BYTES, STUDY_ATTACHMENT_ACCEPT } from "@/lib/study-attachment-constants";
import styles from "./StudyHub.module.css";

function mergeMessages(previous: HubMessage[], incoming: HubMessage[]) {
  const messages = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function timeLabel(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function fileSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(0)} KB`;
}

export function StudyChat({ studyId, viewerId, initial, channelId, channelName = "스터디 대화" }: { studyId: string; viewerId: string; initial: HubMessagePage; channelId?: string; channelName?: string }) {
  const [messages, setMessages] = useState(initial.messages);
  const [hasOlder, setHasOlder] = useState(initial.hasMore);
  const [content, setContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const messagesRef = useRef(initial.messages);
  const blockedRef = useRef(false);
  const fetchingRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const addMessages = useCallback((incoming: HubMessage[]) => {
    const merged = mergeMessages(messagesRef.current, incoming);
    messagesRef.current = merged;
    setMessages(merged);
  }, []);

  const fetchPage = useCallback(async (query: string): Promise<HubMessagePage | null> => {
    const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query);
    if (channelId) params.set("channel", channelId);
    const response = await fetch(`/api/studies/${studyId}/chat?${params}`, { cache: "no-store" });
    if (response.status === 401 || response.status === 403) {
      blockedRef.current = true;
      setBlocked(true);
      messagesRef.current = [];
      setMessages([]);
      setError("로그인 또는 스터디 멤버 권한이 필요합니다. 페이지를 새로고침해 주세요.");
      return null;
    }
    if (!response.ok) throw new Error("대화를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    return await response.json() as HubMessagePage;
  }, [studyId, channelId]);

  const refresh = useCallback(async () => {
    if (blockedRef.current || fetchingRef.current || document.visibilityState === "hidden") return;
    fetchingRef.current = true;
    try {
      let cursor = messagesRef.current.at(-1)?.id;
      // 마지막으로 본 메시지 다음부터 차례로 받아 중간 대화가 빠지지 않게 한다.
      do {
        const page = await fetchPage(cursor ? `?after=${cursor}` : "");
        if (!page) return;
        addMessages(page.messages);
        if (!cursor) setHasOlder(page.hasMore);
        cursor = page.hasMore && page.messages.length ? page.messages.at(-1)?.id : undefined;
      } while (cursor);
      setError("");
    } catch {
      setError("대화를 불러오지 못했습니다. 연결 상태를 확인해 주세요.");
    } finally {
      fetchingRef.current = false;
    }
  }, [addMessages, fetchPage]);

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), 8000);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [refresh]);

  async function loadOlder() {
    const first = messagesRef.current[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await fetchPage(`?before=${first.id}`);
      if (page) { addMessages(page.messages); setHasOlder(page.hasMore); setError(""); }
    } catch { setError("이전 대화를 불러오지 못했습니다."); }
    finally { setLoadingOlder(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || blocked || (!content.trim() && !file)) return;
    setPending(true);
    setError("");
    try {
      const data = new FormData();
      data.set("content", content);
      if (file) data.set("file", file);
      const result = await sendStudyMessageAction(studyId, data, channelId);
      if (!result.ok) setError(result.message);
      else {
        setContent("");
        setFile(null);
        if (fileRef.current) fileRef.current.value = "";
        await refresh();
        bottomRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    } catch { setError("메시지를 보내지 못했습니다. 다시 시도해 주세요."); }
    finally { setPending(false); }
  }

  return <section className={styles.chat} aria-label="스터디 대화방">
    <div className={styles.sectionHead}><div><h2># {channelName}</h2><p>승인된 멤버끼리 이야기해요 · 약 8초마다 새 대화 확인</p></div><button type="button" className="button button--ghost" onClick={() => void refresh()} disabled={blocked}>새로고침</button></div>
    <div className={styles.messages} aria-label="대화 목록">
      {hasOlder && !blocked && <button className={styles.more} type="button" onClick={() => void loadOlder()} disabled={loadingOlder}>{loadingOlder ? "불러오는 중…" : "이전 대화 보기"}</button>}
      {!messages.length && !blocked && <p className={styles.empty}>아직 대화가 없어요. 첫 인사를 나눠 보세요!</p>}
      {messages.map((message) => <article className={`${styles.message} ${message.authorId === viewerId ? styles.mine : ""}`} key={message.id}>
        <div className={styles.messageMeta}>{message.authorId ? <Link href={`/users/${message.authorId}`}>{message.nickname}</Link> : <b>{message.nickname}</b>}<time dateTime={message.createdAt}>{timeLabel(message.createdAt)}</time></div>
        {message.content && <p>{message.content}</p>}
        {message.attachment && <div className={styles.attachment}>
          {message.attachment.mime.startsWith("image/") && <a href={`/api/studies/${studyId}/messages/${message.id}/attachment?download=1`} aria-label={`${message.attachment.name} 다운로드`}>
            {/* Authenticated images must be requested by the browser with its session cookie. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/studies/${studyId}/messages/${message.id}/attachment`} alt={message.attachment.name} loading="lazy" />
          </a>}
          <a className={styles.fileLink} href={`/api/studies/${studyId}/messages/${message.id}/attachment?download=1`} download><span>📎 {message.attachment.name}</span><small>{fileSize(message.attachment.size)} · 다운로드</small></a>
        </div>}
      </article>)}
      <div ref={bottomRef} />
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <form onSubmit={submit}>
      {file && <div className={styles.selectedFile}><span>📎 {file.name} · {fileSize(file.size)}</span><button type="button" onClick={() => { setFile(null); if (fileRef.current) fileRef.current.value = ""; }}>첨부 취소</button></div>}
      <div className={styles.composer}><label className={styles.srOnly} htmlFor="study-message">메시지</label><textarea id="study-message" value={content} onChange={(event) => setContent(event.target.value)} maxLength={1000} rows={2} placeholder="멤버들에게 메시지를 남겨 보세요." disabled={blocked || pending} /><label className={`${styles.attachButton} ${blocked || pending ? styles.disabled : ""}`} htmlFor="study-file">📎 파일 첨부<input className={styles.srOnly} id="study-file" ref={fileRef} type="file" accept={STUDY_ATTACHMENT_ACCEPT} disabled={blocked || pending} onChange={(event) => { const next = event.target.files?.[0] ?? null; if (next && next.size > MAX_STUDY_ATTACHMENT_BYTES) { setFile(null); event.target.value = ""; setError("파일은 2MB 이하여야 합니다."); } else { setFile(next); setError(""); } }} /></label><button type="submit" className="button button--primary" disabled={pending || blocked || (!content.trim() && !file)}>{pending ? "전송 중…" : "보내기"}</button></div>
      <p className={styles.fileHint}>파일 1개 · 최대 2MB · JPG, PNG, WebP, PDF, TXT, ZIP, DOCX, XLSX, PPTX</p>
    </form>
  </section>;
}
