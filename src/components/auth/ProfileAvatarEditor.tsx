"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { changeProfileAvatarAction, removeProfileAvatarAction } from "@/app/actions/profile-avatar";
import { ProfileAvatar } from "./ProfileAvatar";
import styles from "./ProfilePage.module.css";

export function ProfileAvatarEditor({ id, nickname, revision }: { id: string; nickname: string; revision: string }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  async function upload(file: File | undefined) {
    if (!file || pending) return;
    if (file.size > 2 * 1024 * 1024) { setMessage("사진은 2MB 이하여야 합니다."); if (input.current) input.current.value = ""; return; }
    setPending(true);
    try {
      const data = new FormData(); data.set("image", file);
      const result = await changeProfileAvatarAction(data); setMessage(result.message);
      if (result.ok) router.refresh();
    } catch { setMessage("사진을 저장하지 못했습니다. 다시 시도해 주세요."); }
    finally { setPending(false); if (input.current) input.current.value = ""; }
  }
  async function remove() {
    if (pending || !window.confirm("프로필 사진을 삭제할까요?")) return;
    setPending(true);
    try { const result = await removeProfileAvatarAction(); setMessage(result.message); if (result.ok) router.refresh(); }
    catch { setMessage("사진을 삭제하지 못했습니다."); }
    finally { setPending(false); }
  }
  return <div className={styles.avatarEditor}>
    <ProfileAvatar id={id} nickname={nickname} revision={revision} />
    <label className={styles.photoButton} htmlFor="profile-avatar-file">{pending ? "저장 중…" : "사진 변경"}<input ref={input} className={styles.hiddenInput} id="profile-avatar-file" type="file" accept=".jpg,.jpeg,.png,.webp" disabled={pending} onChange={(event) => void upload(event.target.files?.[0])} /></label>
    {revision && <button className={styles.photoRemove} type="button" onClick={() => void remove()} disabled={pending}>사진 삭제</button>}
    {message && <p className={styles.photoMessage} role="status">{message}</p>}
  </div>;
}
