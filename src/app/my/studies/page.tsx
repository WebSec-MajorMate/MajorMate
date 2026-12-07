import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { AuthSetupNotice } from "@/components/auth/AuthSetupNotice";
import { SiteFrame } from "@/components/layout/SiteChrome";
import { StudyCard } from "@/components/studies/StudyCard";
import { isAuthConfigured } from "@/lib/auth-config";
import { getMyStudyGroups } from "@/lib/studies";
import styles from "./studies.module.css";

export const instant = false;

export default async function MyStudiesPage() {
  await connection();
  if (!isAuthConfigured()) return <AuthSetupNotice />;
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=%2Fmy%2Fstudies");
  const studies = await getMyStudyGroups(session.user.id);
  return <SiteFrame user={session.user}><main className="page-wrap">
    <Link className="back-link" href="/my">← 마이페이지</Link>
    <section className={`page-intro ${styles.intro}`}><div><span className="eyebrow">MY STUDIES</span><h1>함께하는 <em>스터디</em></h1><p>그룹장으로 만든 스터디와 멤버로 참여 중인 스터디를 모두 모았어요.</p></div><Link className="button button--primary" href="/studies">스터디 찾기</Link></section>
    <div className="results-head"><span>참여 중인 스터디 <b>{studies.length}</b>개</span></div>
    <section className="study-grid">{studies.length ? studies.map((study) => <StudyCard key={study.id} study={study} membership={study.membership} />) : <div className={`empty-state ${styles.empty}`}><b>참여 중인 스터디가 없어요</b><p>새 스터디를 만들거나 관심 있는 스터디에 참여해 보세요.</p><Link className="button button--primary" href="/studies">스터디 둘러보기</Link></div>}</section>
  </main></SiteFrame>;
}
