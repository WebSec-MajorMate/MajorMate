import { auth } from "@/auth";
import { getHubMessages, HubError } from "@/lib/study-hub";
import { hubIdSchema } from "@/lib/study-hub-types";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ studyId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "로그인이 필요합니다." }, { status: 401, headers });
  const { studyId } = await params;
  const search = new URL(request.url).searchParams;
  const before = search.get("before");
  const after = search.get("after");
  const channel = search.get("channel");
  if (!hubIdSchema.safeParse(studyId).success || (before && after) || (before !== null && !hubIdSchema.safeParse(before).success) || (after !== null && !hubIdSchema.safeParse(after).success) || (channel !== null && !hubIdSchema.safeParse(channel).success)) {
    return Response.json({ error: "잘못된 요청입니다." }, { status: 400, headers });
  }
  try {
    const cursor = before ? { direction: "before" as const, id: before } : after ? { direction: "after" as const, id: after } : undefined;
    const page = await getHubMessages(studyId, session.user.id, cursor, channel ?? undefined);
    if (!page) return Response.json({ error: "승인된 스터디 멤버만 대화를 볼 수 있습니다." }, { status: 403, headers });
    return Response.json(page, { headers });
  } catch (error) {
    if (error instanceof HubError) return Response.json({ error: error.message }, { status: 400, headers });
    console.error("Failed to load study chat", error);
    return Response.json({ error: "대화를 불러오지 못했습니다." }, { status: 500, headers });
  }
}
