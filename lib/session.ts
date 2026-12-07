/**
 * A random visitor-session id in a cookie, used only to share a per-IP allowance fairly between people behind one
 * carrier address (CGNAT, lib/surge.ts). It holds nothing about the visitor, is hashed before it reaches the store,
 * and lasts until the browser closes. Clearing it gives a fresh session, still inside the per-IP limit.
 */
import { randomBytes } from "node:crypto";

export const SESSION_COOKIE = "aa_sid";
const VALID = /^[A-Za-z0-9_-]{16,64}$/;

/** The session id from the request's cookie, or a new one (and the Set-Cookie header to send it back). */
export function visitorSession(req: Request): { id: string; setCookie: string | null } {
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)aa_sid=([^;]+)/);
  const v = m?.[1]?.trim();
  if (v && VALID.test(v)) return { id: v, setCookie: null };
  const id = randomBytes(16).toString("base64url");
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return { id, setCookie: `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax${secure}` };
}
