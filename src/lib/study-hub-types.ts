import { z } from "zod";

export const hubIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
export const hubContentSchema = z.string().trim().min(1).max(1000);
export const channelNameSchema = z.string().trim().min(1).max(30).regex(/^[\p{L}\p{N}_ -]+$/u);

export type HubActionState = { ok: boolean; message: string };
export type HubMessage = {
  id: string;
  authorId: string | null;
  nickname: string;
  content: string;
  attachment?: { name: string; mime: string; size: number };
  createdAt: string;
};
export type HubMessagePage = { messages: HubMessage[]; hasMore: boolean };
