import { auth } from "@/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { hubIdSchema } from "@/lib/study-hub-types";
import User from "@/models/User";

export async function GET(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  if (!hubIdSchema.safeParse(userId).success) return new Response(null, { status: 404 });
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  await connectToDatabase();
  const user = await User.findById(userId).select("+avatarData avatarMime");
  if (!user?.avatarData || !user.avatarMime) return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  return new Response(new Uint8Array(user.avatarData), { headers: { "Content-Type": user.avatarMime, "Content-Length": String(user.avatarData.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } });
}
