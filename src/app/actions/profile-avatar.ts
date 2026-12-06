"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { communityActor } from "@/lib/community-policy";
import { validateCommunityImage, validateCommunityImageName } from "@/lib/community-images";
import User from "@/models/User";

const MAX_BYTES = 2 * 1024 * 1024;
export async function changeProfileAvatarAction(data: FormData) {
  try {
    const actor = await communityActor("profile-avatar", 10);
    const file = data.get("image");
    if (!file || typeof file === "string" || !file.size || file.size > MAX_BYTES) return { ok: false, message: "2MB 이하의 이미지를 선택해 주세요." };
    validateCommunityImageName(file.name, file.type);
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length !== file.size || bytes.length > MAX_BYTES) return { ok: false, message: "이미지 크기를 확인해 주세요." };
    validateCommunityImage(bytes, file.type);
    await User.updateOne({ _id: actor.id }, { $set: { avatarData: bytes, avatarMime: file.type, avatarRevision: randomUUID() } }, { runValidators: true });
    revalidatePath("/my"); revalidatePath(`/users/${actor.id}`);
    return { ok: true, message: "프로필 사진이 변경됐어요." };
  } catch (error) {
    if (error instanceof Error && /이미지|파일|로그인|계정|요청/.test(error.message)) return { ok: false, message: error.message };
    console.error("Profile avatar update failed", error);
    return { ok: false, message: "사진을 저장하지 못했습니다. 다시 시도해 주세요." };
  }
}

export async function removeProfileAvatarAction() {
  try {
    const actor = await communityActor("profile-avatar", 10);
    await User.updateOne({ _id: actor.id }, { $unset: { avatarData: 1, avatarMime: 1 }, $set: { avatarRevision: "" } });
    revalidatePath("/my"); revalidatePath(`/users/${actor.id}`);
    return { ok: true, message: "프로필 사진을 삭제했어요." };
  } catch { return { ok: false, message: "사진을 삭제하지 못했습니다. 다시 시도해 주세요." }; }
}
