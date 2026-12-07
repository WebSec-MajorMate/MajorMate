"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createStudyChannelAction } from "@/app/actions/study-hub";
import styles from "@/app/studies/[studyId]/room/room.module.css";

export function CreateChannelForm({ studyId }: { studyId: string }) {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !name.trim()) return;
    setPending(true);
    try {
      const data = new FormData(); data.set("name", name);
      const result = await createStudyChannelAction(studyId, data);
      setMessage(result.message);
      if (result.ok) { setName(""); router.refresh(); }
    } catch { setMessage("채널을 만들지 못했습니다. 다시 시도해 주세요."); }
    finally { setPending(false); }
  }
  return <details className={styles.createChannel}><summary>＋ 채팅 채널 만들기</summary><form onSubmit={submit}><label htmlFor="channel-name">채널 이름</label><input id="channel-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={30} placeholder="예: 과제 질문" required /><button type="submit" disabled={pending || !name.trim()}>{pending ? "생성 중…" : "만들기"}</button>{message && <p role="status">{message}</p>}</form></details>;
}
