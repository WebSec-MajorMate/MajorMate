import { auth } from "@/auth";
import { cookies } from "next/headers";
import { googleConfig, googleRequestOrigin } from "@/lib/google-calendar-api";
import { beginGoogleConnect, disconnectGoogleSync, googleSyncStatus, retryGoogleSync } from "@/lib/google-calendar-sync";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "로그인이 필요합니다." }, { status: 401, headers });
  try { return Response.json({ configured: !!googleConfig(), ...await googleSyncStatus(session.user.id, new URL(request.url).searchParams.get("studyId") ?? "") }, { headers }); }
  catch { return Response.json({ error: "연결 상태를 확인할 수 없습니다." }, { status: 403, headers }); }
}
export async function POST(request: Request) {
  const config = googleConfig();
  if (!config) return Response.json({ error: "Google Calendar 연결이 설정되지 않았습니다." }, { status: 503, headers });
  if (request.headers.get("origin") !== config.origin || googleRequestOrigin(request) !== config.origin) return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403, headers });
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "로그인이 필요합니다." }, { status: 401, headers });
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 2048) throw new Error();
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new Error();
    const reader = request.body?.getReader(); if (!reader) throw new Error();
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > 2048) { await reader.cancel(); throw new Error(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const text = Buffer.concat(chunks).toString("utf8");
    const body = JSON.parse(text); if (typeof body.studyId !== "string") throw new Error();
    if (body.action === "connect") {
      const result = await beginGoogleConnect(session.user.id, body.studyId);
      (await cookies()).set("__Secure-mm-google-state", result.state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/calendar/google", maxAge: 600 });
      return Response.json({ url: result.url }, { headers });
    }
    if (body.action === "retry") await retryGoogleSync(session.user.id, body.studyId);
    else if (body.action === "disconnect") await disconnectGoogleSync(session.user.id, body.studyId);
    else throw new Error();
    return Response.json({ ok: true }, { headers });
  } catch { return Response.json({ error: "요청을 완료하지 못했습니다. 그룹장 권한과 연결 상태를 확인하고 잠시 후 다시 시도해 주세요." }, { status: 400, headers }); }
}
