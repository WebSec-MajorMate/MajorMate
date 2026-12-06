import { auth } from "@/auth";
import { cookies } from "next/headers";
import { googleConfig, googleRequestOrigin } from "@/lib/google-calendar-api";
import { finishGoogleConnect, retryGoogleSync } from "@/lib/google-calendar-sync";
export async function GET(request: Request) {
  const config = googleConfig();
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  if (!config || googleRequestOrigin(request) !== config.origin) return new Response("연결 설정을 확인해 주세요.", { status: 400, headers });
  const jar = await cookies();
  const cookieState = jar.get("__Secure-mm-google-state")?.value ?? "";
  jar.set("__Secure-mm-google-state", "", { httpOnly: true, secure: true, sameSite: "lax", path: "/api/calendar/google", maxAge: 0 });
  const destination = new URL("/calendar", config.origin);
  try {
    const session = await auth(); if (!session?.user?.id) throw new Error();
    const query = new URL(request.url).searchParams; if (query.has("error")) throw new Error();
    const studyId = await finishGoogleConnect(session.user.id, query.get("state") ?? "", cookieState, query.get("code") ?? "");
    try { await retryGoogleSync(session.user.id, studyId); } catch {}
    destination.searchParams.set("studyId", studyId); destination.searchParams.set("google", "connected");
  } catch { destination.searchParams.set("google", "failed"); }
  return new Response(null, { status: 303, headers: { ...headers, Location: destination.toString() } });
}
