import styles from "./ProfilePage.module.css";

export function ProfileAvatar({ id, nickname, revision }: { id: string; nickname: string; revision: string }) {
  return <div className={styles.avatar}>
    {revision ? (
      // Profile images require the browser's authenticated session cookie.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={`/api/users/${id}/avatar?v=${encodeURIComponent(revision)}`} alt={`${nickname}의 프로필 사진`} />
    ) : <span aria-label="기본 프로필 사진">{nickname.slice(0, 1)}</span>}
  </div>;
}
