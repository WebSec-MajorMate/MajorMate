import "server-only";
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
export class GoogleSyncError extends Error {
  constructor() { super("Google Calendar 요청을 완료하지 못했습니다. 설정과 연결을 확인하고 다시 시도해 주세요."); }
}
export function googleConfig() {
  const { GOOGLE_CALENDAR_CLIENT_ID: clientId, GOOGLE_CALENDAR_CLIENT_SECRET: clientSecret,
    GOOGLE_CALENDAR_REDIRECT_URI: redirectUri, GOOGLE_CALENDAR_TOKEN_KEY: tokenKey } = process.env;
  if (!clientId || !clientSecret || !redirectUri || !tokenKey || !/^[a-f0-9]{64}$/i.test(tokenKey)) return null;
  try {
    const url = new URL(redirectUri);
    if (url.protocol !== "https:" || url.pathname !== "/api/calendar/google/callback" || url.search || url.hash || url.username || url.password) return null;
    return { clientId, clientSecret, redirectUri, origin: url.origin, key: Buffer.from(tokenKey, "hex") };
  } catch { return null; }
}
// Only used to validate the incoming authority, never to construct OAuth redirects.
// Deployment proxies must overwrite forwarded headers with the public HTTPS host.
export function googleRequestOrigin(request: Request) {
  try {
    const url = new URL(request.url);
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
    const protocol = request.headers.get("x-forwarded-proto") ?? url.protocol.slice(0, -1);
    return new URL(`${protocol}://${host}`).origin;
  } catch { return ""; }
}
export function digest(value: string) { return createHash("sha256").update(value).digest("hex"); }
export function encrypt(value: string, context: string) {
  const config = googleConfig(); if (!config) throw new GoogleSyncError();
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", config.key, iv);
  cipher.setAAD(Buffer.from(context));
  return [iv, cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()].map((v) => v.toString("base64url")).join(".");
}
export function decrypt(value: string, context: string) {
  const config = googleConfig(); if (!config) throw new GoogleSyncError();
  try {
    const [iv, body, final, tag] = value.split(".").map((v) => Buffer.from(v, "base64url"));
    const cipher = createDecipheriv("aes-256-gcm", config.key, iv); cipher.setAAD(Buffer.from(context)); cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(body), cipher.update(final), cipher.final()]).toString("utf8");
  } catch { throw new GoogleSyncError(); }
}
// Never include Google response bodies, tokens or request URLs in public errors/logs.
export async function googleRequest(url: string, init: RequestInit) {
  try { return await fetch(url, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) }); }
  catch { throw new GoogleSyncError(); }
}
export async function tokenRequest(params: Record<string, string>) {
  const config = googleConfig(); if (!config) throw new GoogleSyncError();
  const response = await googleRequest("https://oauth2.googleapis.com/token", {
    method: "POST", body: new URLSearchParams({ ...params, client_id: config.clientId, client_secret: config.clientSecret }),
  });
  if (!response.ok) throw new GoogleSyncError();
  const body = await response.json();
  if (typeof body.access_token !== "string" || !body.access_token) throw new GoogleSyncError();
  return body as { access_token: string; refresh_token?: string; scope?: string };
}
export async function createCalendar(accessToken: string, title: string) {
  const response = await googleRequest("https://www.googleapis.com/calendar/v3/calendars", {
    method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ summary: `MajorMate · ${title}`, timeZone: "Asia/Seoul", description: "MajorMate 단방향 동기화. 공유 및 권한 회수는 소유자가 직접 관리하세요." }),
  });
  if (!response.ok) throw new GoogleSyncError();
  const body = await response.json(); if (typeof body.id !== "string" || !body.id || body.id === "primary") throw new GoogleSyncError();
  return body.id as string;
}
export async function sendEvent(token: string, calendarId: string, eventId: string, operation: string, payload: unknown) {
  const root = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const url = `${root}/${eventId}`;
  if (operation === "DELETE") {
    const response = await googleRequest(url, { method: "DELETE", headers });
    if (!response.ok && response.status !== 404 && response.status !== 410) throw new GoogleSyncError();
    return;
  }
  const body = JSON.stringify(payload);
  let response = await googleRequest(url, { method: "PUT", headers, body });
  if (response.status === 404) {
    response = await googleRequest(root, { method: "POST", headers, body: JSON.stringify({ ...(payload as object), id: eventId }) });
    if (response.status === 409) response = await googleRequest(url, { method: "PUT", headers, body });
  }
  if (!response.ok) throw new GoogleSyncError();
}
