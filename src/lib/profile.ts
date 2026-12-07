import "server-only";

import { isValidObjectId } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { validProfileUrl, type ProfileInput } from "@/lib/profile-validation";
import User from "@/models/User";

export type ProfileSnapshot = {
  id: string;
  name: string;
  email: string;
  nickname: string;
  major: string;
  grade: number;
  bio: string;
  mannerScore: number;
  studyTags: string[];
  studyStyle: ProfileInput["studyStyle"];
  githubUrl: string;
  linkedinUrl: string;
  websiteUrl: string;
  avatarRevision: string;
};

function safeLink(value: unknown, kind: "github" | "linkedin" | "website") {
  return typeof value === "string" && value.length <= 300 && validProfileUrl(value, kind) ? value : "";
}

function toProfileSnapshot(user: Record<string, unknown>): ProfileSnapshot {
  const score = Number(user.mannerScore);
  const studyStyle = user.studyStyle;

  return {
    id: String(user._id),
    name: String(user.name),
    email: String(user.email),
    nickname: String(user.nickname),
    major: String(user.major),
    grade: Number(user.grade),
    bio: typeof user.bio === "string" ? user.bio : "",
    mannerScore: Number.isFinite(score) ? score : 36.5,
    studyTags: Array.isArray(user.studyTags) ? user.studyTags.filter((tag): tag is string => typeof tag === "string") : [],
    studyStyle: studyStyle === "ONLINE" || studyStyle === "OFFLINE" || studyStyle === "HYBRID" ? studyStyle : "ANY",
    githubUrl: safeLink(user.githubUrl, "github"), linkedinUrl: safeLink(user.linkedinUrl, "linkedin"), websiteUrl: safeLink(user.websiteUrl, "website"),
    avatarRevision: typeof user.avatarRevision === "string" ? user.avatarRevision : "",
  };
}

export async function getMyProfile(userId: string) {
  if (!isValidObjectId(userId)) return null;

  await connectToDatabase();
  const user = await User.findById(userId)
    .select("name email nickname major grade bio mannerScore studyTags studyStyle githubUrl linkedinUrl websiteUrl avatarRevision")
    .lean();

  return user ? toProfileSnapshot(user as unknown as Record<string, unknown>) : null;
}

// 다른 회원에게는 이름, 이메일 등 계정 정보 없이 공개 프로필 필드만 전달한다.
export async function getPublicProfile(userId: string) {
  if (!isValidObjectId(userId)) return null;
  await connectToDatabase();
  const user = await User.findById(userId).select("nickname major grade bio mannerScore studyTags studyStyle githubUrl linkedinUrl websiteUrl avatarRevision").lean();
  if (!user) return null;
  const score = Number(user.mannerScore);
  return {
    id: String(user._id), nickname: user.nickname, major: user.major, grade: user.grade,
    bio: user.bio ?? "", mannerScore: Number.isFinite(score) ? score : 36.5,
    studyTags: Array.isArray(user.studyTags) ? user.studyTags : [], studyStyle: user.studyStyle ?? "ANY",
    githubUrl: safeLink(user.githubUrl, "github"), linkedinUrl: safeLink(user.linkedinUrl, "linkedin"), websiteUrl: safeLink(user.websiteUrl, "website"), avatarRevision: user.avatarRevision ?? "",
  };
}

export async function updateMyProfile(userId: string, profile: ProfileInput) {
  if (!isValidObjectId(userId)) return null;

  await connectToDatabase();
  const user = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        name: profile.name,
        nickname: profile.nickname,
        major: profile.major,
        grade: profile.grade,
        bio: profile.bio,
        githubUrl: profile.githubUrl,
        linkedinUrl: profile.linkedinUrl,
        websiteUrl: profile.websiteUrl,
        studyTags: profile.studyTags,
        studyStyle: profile.studyStyle,
      },
    },
    { new: true, runValidators: true },
  )
    .select("name email nickname major grade bio mannerScore studyTags studyStyle githubUrl linkedinUrl websiteUrl avatarRevision")
    .lean();

  return user ? toProfileSnapshot(user as unknown as Record<string, unknown>) : null;
}
