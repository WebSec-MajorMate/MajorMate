import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { AuthSetupNotice } from "@/components/auth/AuthSetupNotice";
import { SiteFrame } from "@/components/layout/SiteChrome";
import { ProfileAvatar } from "@/components/auth/ProfileAvatar";
import { ProfileLinks } from "@/components/auth/ProfileLinks";
import { isAuthConfigured } from "@/lib/auth-config";
import { getPublicProfile } from "@/lib/profile";

export const instant = false;

export default async function UserProfilePage({ params }: { params: Promise<{ userId: string }> }) {
  await connection();
  if (!isAuthConfigured()) return <AuthSetupNotice />;
  const { userId } = await params;
  const session = await auth();
  if (!session?.user?.id) redirect(`/login?callbackUrl=${encodeURIComponent(`/users/${userId}`)}`);
  const profile = await getPublicProfile(userId);
  if (!profile) notFound();
  const style = { ONLINE: "온라인 선호", OFFLINE: "오프라인 선호", HYBRID: "온·오프라인 모두 가능", ANY: "방식 무관" }[profile.studyStyle] ?? "방식 무관";
  return <SiteFrame user={session.user}><main className="page-wrap narrow-page">
    <Link className="back-link" href="/studies">← 스터디 둘러보기</Link>
    <section className="study-detail-card"><div className="account-hero"><ProfileAvatar id={profile.id} nickname={profile.nickname} revision={profile.avatarRevision} /><div><p>MAJORMATE PROFILE</p><h1>{profile.nickname}</h1><span>{profile.major} · {profile.grade}학년</span><ProfileLinks githubUrl={profile.githubUrl} linkedinUrl={profile.linkedinUrl} websiteUrl={profile.websiteUrl} /></div></div>
      <div className="study-detail-grid"><div><small>매너온도</small><b>{profile.mannerScore.toFixed(1)}°C</b></div><div><small>선호 방식</small><b>{style}</b></div></div>
      <h2>한 줄 소개</h2><p className="study-detail-description">{profile.bio || "아직 작성한 소개가 없어요."}</p>
      <h2>학습 성향</h2>{profile.studyTags.length ? <div className="profile-tag-list">{profile.studyTags.map((tag, index) => <span className="profile-tag" key={`${tag}-${index}`}>#{tag}</span>)}</div> : <p className="panel-copy">등록한 성향 태그가 없어요.</p>}
      {session.user.id === profile.id && <Link className="button button--outline" href="/my">내 프로필 수정하기</Link>}
    </section>
  </main></SiteFrame>;
}
