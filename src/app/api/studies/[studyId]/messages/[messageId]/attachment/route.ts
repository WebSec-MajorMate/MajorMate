import { auth } from "@/auth";
import { getHubAttachment } from "@/lib/study-hub";
import { hubIdSchema } from "@/lib/study-hub-types";

export async function GET(request: Request, { params }: { params: Promise<{ studyId: string; messageId: string }> }) {
  const { studyId, messageId } = await params;
  if (!hubIdSchema.safeParse(studyId).success || !hubIdSchema.safeParse(messageId).success) return new Response(null, { status: 404 });
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const file = await getHubAttachment(studyId, session.user.id, messageId);
  if (!file) return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const inline = file.mime.startsWith("image/") && new URL(request.url).searchParams.get("download") !== "1";
  const filename = encodeURIComponent(file.name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(new Uint8Array(file.data), { headers: {
    "Content-Type": inline ? file.mime : "application/octet-stream",
    "Content-Length": String(file.size), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="download"; filename*=UTF-8''${filename}`,
  } });
}
