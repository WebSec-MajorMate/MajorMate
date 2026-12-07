import Link from "next/link";
import { ProfileEditForm } from "@/components/auth/ProfileEditForm";
import { ProfileAvatarEditor } from "@/components/auth/ProfileAvatarEditor";
import { ProfileLinks } from "@/components/auth/ProfileLinks";
import { SiteFrame } from "@/components/layout/SiteChrome";
import { ProfileActivityMenu } from "./ProfileActivityMenu";
import type { ScrapSummary } from "@/lib/community";
import type { ProfileSnapshot } from "@/lib/profile";
import type { ProfileActivitySummary } from "@/lib/profile-activities";
import type { MyStudyGroup } from "@/lib/studies";
import type { getMyProfilePosts } from "@/lib/profile-posts";
import { POST_CATEGORY_LABELS } from "@/lib/community-types";
import styles from "./ProfilePage.module.css";

type Props = { user: ProfileSnapshot; studies: MyStudyGroup[]; scraps: ScrapSummary[]; activities: ProfileActivitySummary[] | null; postData: Awaited<ReturnType<typeof getMyProfilePosts>>; tab: "studies" | "posts" | "scraps" | "activities"; editing: boolean; saved: boolean };

export function ProfileDashboard({ user, studies, scraps, activities, postData, tab, editing, saved }: Props) {
  const studyStyle = { ONLINE: "온라인 선호", OFFLINE: "오프라인 선호", HYBRID: "온·오프라인 모두 가능", ANY: "방식 무관" }[user.studyStyle];
  const tabs = [{ id: "studies", label: "참여 스터디", count: studies.length }, { id: "posts", label: "작성한 글", count: postData.total }, { id: "scraps", label: "스크랩", count: undefined }, { id: "activities", label: "내 활동", count: activities?.length }];
  return <SiteFrame user={user}>
    <link rel="stylesheet" href="/profile-activities.css?v=4" precedence="profile-activities" />
    <main className={styles.page}>
      <div className={styles.eyebrow}>MY MAJORMATE <span>·</span> PROFILE</div>
      <section className={styles.hero} aria-label="내 프로필">
        <ProfileAvatarEditor id={user.id} nickname={user.nickname} revision={user.avatarRevision} />
        <div className={styles.identity}>
          <div className={styles.titleRow}><div><span className={styles.kicker}>나의 프로필</span><h1>{user.nickname}</h1></div><Link className={styles.editButton} href="/my?edit=1#profile-edit">프로필 편집</Link></div>
          <p className={styles.major}>{user.major} · {user.grade}학년</p>
          <div className={styles.stats}><span><b>{studies.length}</b> 참여 스터디</span><span><b>{postData.total}</b> 작성한 글</span><span><b>{user.mannerScore.toFixed(1)}°C</b> 매너온도</span></div>
          <p className={styles.bio}>{user.bio || "아직 소개가 없어요. 나의 관심 분야와 목표를 적어 보세요."}</p>
          <ProfileLinks githubUrl={user.githubUrl} linkedinUrl={user.linkedinUrl} websiteUrl={user.websiteUrl} />
          <div className={styles.tags}><span>{studyStyle}</span>{user.studyTags.map((tag, index) => <span key={`${tag}-${index}`}>#{tag}</span>)}</div>
        </div>
      </section>
      <section className={styles.feed} aria-label="내 활동 모아보기">
        <nav className={styles.tabs} aria-label="프로필 활동 분류">{tabs.map((item) => <Link key={item.id} href={`/my?tab=${item.id}#profile-feed`} aria-current={tab === item.id ? "page" : undefined} className={tab === item.id ? styles.selected : ""}>{item.label}{item.count !== undefined && <span>{item.count}</span>}</Link>)}</nav>
        <div id="profile-feed" className={styles.feedBody}>
          {tab === "studies" && <><div className={styles.feedHead}><div><span>MY STUDIES</span><h2>함께하는 스터디</h2><p>그룹장으로 만든 스터디와 참여가 승인된 스터디예요.</p></div><Link href="/studies">스터디 찾기 →</Link></div>
            {studies.length ? <div className={styles.grid}>{studies.map((study) => <Link className={styles.tile} href={`/studies/${study.id}${study.status === "CLOSED" ? "/room" : ""}`} key={study.id}><div className={styles.tileTop}><span>{study.category} · {study.subject}</span><small>{study.membership === "OWNER" ? "그룹장" : "멤버"}</small></div><h3>{study.title}</h3><p>{study.description}</p><div className={styles.tileFoot}><span>{study.meetingType === "ONLINE" ? "온라인" : "오프라인"} · {study.currentMembers}/{study.maxMembers}명</span><span>{study.status === "CLOSED" ? "그룹방 입장 →" : "모집글 보기 →"}</span></div></Link>)}</div> : <div className={styles.empty}><b>아직 참여 중인 스터디가 없어요</b><p>관심 있는 스터디를 찾거나 직접 만들어 보세요.</p><Link href="/studies">스터디 둘러보기 →</Link></div>}
          </>}
          {tab === "posts" && <><div className={styles.feedHead}><div><span>MY POSTS</span><h2>내가 작성한 글</h2><p>익명 글은 이 목록에서 본인에게만 보여요.</p></div><Link href="/community/new">글 작성하기 →</Link></div>
            {postData.posts.length ? <><div className={styles.grid}>{postData.posts.map((post) => <Link className={styles.postTile} href={`/community/${post.id}`} key={post.id}><div className={styles.tileTop}><span>{POST_CATEGORY_LABELS[post.category]}</span><small>{post.isAnonymous ? "익명 · 나만 확인" : "닉네임 공개"}</small></div><h3>{post.title}</h3><time dateTime={post.createdAt.toISOString()}>{post.createdAt.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "short", day: "numeric" })}</time></Link>)}</div>{postData.total > postData.posts.length && <p className={styles.more}><Link href="/community?activity=mine">커뮤니티에서 전체 글 보기 →</Link></p>}</> : <div className={styles.empty}><b>아직 작성한 글이 없어요</b><p>궁금한 점이나 이야기를 커뮤니티에 남겨 보세요.</p><Link href="/community">커뮤니티 둘러보기 →</Link></div>}
          </>}
          {tab === "scraps" && <><div className={styles.feedHead}><div><span>BOOKMARKS</span><h2>스크랩 보관함</h2><p>관심 있는 게시글과 스터디를 모았어요.</p></div></div>{scraps.length ? <div className={styles.grid}>{scraps.map((scrap) => <Link className={styles.postTile} href={scrap.href} key={`${scrap.targetType}-${scrap.id}`}><div className={styles.tileTop}><span>{scrap.targetType === "POST" ? "게시글" : "스터디"}</span></div><h3>{scrap.title}</h3><p>{scrap.description}</p></Link>)}</div> : <div className={styles.empty}><b>스크랩한 항목이 없어요</b><p>관심 있는 글이나 스터디를 스크랩해 보세요.</p></div>}</>}
          {tab === "activities" && <section id="profile-activities" aria-labelledby="profile-activities-title"><div className={styles.feedHead}><div><span>MY ACTIVITIES</span><h2 id="profile-activities-title">내 활동</h2><p>참여한 대외활동과 증빙을 관리해요.</p></div><Link href="/my/activities/new">활동 추가하기 →</Link></div>{activities?.length ? <ul className="profile-activities-list">{activities.map(({ id, title, url, category }) => <li key={id}><a className="profile-activity-title" href={url} target="_blank" rel="noopener noreferrer">{title}<small>{category} · 증빙 첨부</small></a><ProfileActivityMenu id={id} title={title} /></li>)}</ul> : <div className={styles.empty}><b>{activities ? "추가한 활동이 없어요" : "활동을 불러오지 못했어요"}</b>{activities && <p>참여한 활동을 등록해 보세요.</p>}</div>}</section>}
        </div>
      </section>
      <div className={styles.editor}>{saved && <p role="status" className={styles.saved}>프로필이 저장되었습니다.</p>}<ProfileEditForm key={editing ? "open" : "closed"} profile={user} initialOpen={editing} /></div>
    </main>
  </SiteFrame>;
}
