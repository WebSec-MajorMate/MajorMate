import { auth } from "@/auth";
import { AuthSetupNotice } from "@/components/auth/AuthSetupNotice";
import { ProfileDashboard } from "@/components/auth/ProfileDashboard";
import { isAuthConfigured } from "@/lib/auth-config";
import { listProfileActivities } from "@/lib/profile-activities";
import { getMyProfile } from "@/lib/profile";
import { getMyStudyGroups } from "@/lib/studies";
import { getMyScrapSummaries } from "@/lib/community";
import { getMyProfilePosts } from "@/lib/profile-posts";
import { redirect } from "next/navigation";
import { connection } from "next/server";

// Account routes intentionally wait for a request instead of streaming a static shell.
export const instant = false;

export default async function MyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Auth.js creates cryptographic values while reading the session.
  // Render this account route only after a real request arrives.
  await connection();

  if (!isAuthConfigured()) {
    return <AuthSetupNotice />;
  }

  const session = await auth();

  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/my");
  }

  const [profile, studies, scraps, activities, postData, query] = await Promise.all([
    getMyProfile(session.user.id),
    getMyStudyGroups(session.user.id),
    getMyScrapSummaries(session.user.id),
    listProfileActivities(session.user.id).catch(() => null),
    getMyProfilePosts(session.user.id),
    searchParams,
  ]);

  if (!profile) {
    redirect("/login?callbackUrl=/my");
  }

  const tab = query.tab === "posts" || query.tab === "scraps" || query.tab === "activities" ? query.tab : "studies";
  return <ProfileDashboard user={profile} studies={studies} scraps={scraps} activities={activities} postData={postData} tab={tab} editing={query.edit === "1"} saved={query.saved === "1"} />;
}
