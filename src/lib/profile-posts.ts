import "server-only";
import { isValidObjectId } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import Post from "@/models/Post";

// 세션 사용자의 글만 조회한다. 익명 글의 작성자 연결 정보는 다른 회원에게 제공하지 않는다.
export async function getMyProfilePosts(userId: string) {
  if (!isValidObjectId(userId)) return { posts: [], total: 0 };
  await connectToDatabase();
  const filter = { author: userId, status: { $nin: ["HIDDEN", "DELETED"] as const } };
  const [posts, total] = await Promise.all([Post.find(filter).select("title category isAnonymous createdAt").sort({ createdAt: -1, _id: -1 }).limit(100).lean(), Post.countDocuments(filter)]);
  return { posts: posts.map((post) => ({ id: String(post._id), title: post.title, category: post.category, isAnonymous: post.isAnonymous, createdAt: post.createdAt })), total };
}
