import { z } from "zod";
import { validateCommunityImage } from "@/lib/community-images";
import { MAX_STUDY_ATTACHMENT_BYTES } from "@/lib/study-attachment-constants";
const fileSchema = z.object({
  name: z.string().min(1).max(160).refine((value) => !/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value)),
  size: z.number().int().positive().max(MAX_STUDY_ATTACHMENT_BYTES),
});

export async function validateStudyAttachment(value: unknown) {
  const parsed = fileSchema.safeParse(value);
  if (!parsed.success || !value || typeof value !== "object" || !("arrayBuffer" in value) || typeof value.arrayBuffer !== "function") {
    throw new Error("파일은 2MB 이하이고 올바른 이름이어야 합니다.");
  }
  const { name, size } = parsed.data;
  const extension = name.split(".").pop()?.toLowerCase();
  const mimes: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf",
    txt: "text/plain", zip: "application/zip", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  };
  const mime = extension && Object.hasOwn(mimes, extension) ? mimes[extension] : undefined;
  if (!mime) throw new Error("지원하지 않는 파일 형식입니다.");
  const data = Buffer.from(await value.arrayBuffer());
  if (data.length !== size || data.length > MAX_STUDY_ATTACHMENT_BYTES) throw new Error("파일 크기를 확인해 주세요.");
  if (mime.startsWith("image/")) validateCommunityImage(data, mime);
  else if (extension === "pdf" && data.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("PDF 파일 형식이 올바르지 않습니다.");
  else if (["zip", "docx", "xlsx", "pptx"].includes(extension ?? "") && !(data[0] === 0x50 && data[1] === 0x4b && ((data[2] === 3 && data[3] === 4) || (data[2] === 5 && data[3] === 6) || (data[2] === 7 && data[3] === 8)))) throw new Error("압축 파일 형식이 올바르지 않습니다.");
  else if (extension === "txt" && data.includes(0)) throw new Error("텍스트 파일 형식이 올바르지 않습니다.");
  return { name, size: data.length, mime, data };
}
