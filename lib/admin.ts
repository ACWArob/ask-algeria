/**
 * Tester/admin mode: a signed HttpOnly cookie that exempts one person (Adam) from the per-visitor daily limit only.
 * The kill switch, the daily budget and the global spend cap still apply (lib/spend.ts allowAi).
 *
 * Off unless ADMIN_TOKEN is set to 16+ characters. The cookie is `<expiryEpochSeconds>.<base64url HMAC-SHA256>`;
 * the key mixes AUTH_SECRET (or IP_HASH_SECRET, or SITE_PASSWORD) with ADMIN_TOKEN, so rotating the token logs the
 * admin out, and the message is prefixed "admin." so a site-login cookie is never a valid admin cookie (or the reverse).
 * Web Crypto only, like lib/auth.ts. The token is never put in a URL, a log or the cookie itself.
 */
import { safeEqual } from "@/lib/auth";
import { sharedKv } from "@/lib/kv";
import { hashIp } from "@/lib/spend";

export const ADMIN_COOKIE = "aa_admin";
export const ADMIN_MAX_AGE_S = 60 * 60 * 24 * 7;

/** Reads ADMIN_TOKEN, AUTH_SECRET, IP_HASH_SECRET and SITE_PASSWORD. */
export type AdminEnv = Record<string, string | undefined>;

const enc = new TextEncoder();
const SALT = "ask-algeria/admin-key/v1";
const MIN_TOKEN = 16;

const adminToken = (env: AdminEnv) => {
  const t = env.ADMIN_TOKEN?.trim() ?? "";
  return t.length >= MIN_TOKEN ? t : null;
};

export const adminEnabled = (env: AdminEnv = process.env) => adminToken(env) !== null;

/** Does the typed token match ADMIN_TOKEN? Constant time; false when admin mode is off. */
export async function adminTokenMatches(env: AdminEnv, typed: string): Promise<boolean> {
  const t = adminToken(env);
  return t !== null && safeEqual(typed, t);
}

/**
 * Does the typed token match REPORTS_TOKEN? That is a separate, narrower token for the machine that copies reports to
 * Notion: the reports endpoint accepts it, nothing else does (no /admin sign-in, no limit bypass). Off below 16 characters.
 */
export async function reportsTokenMatches(env: AdminEnv, typed: string): Promise<boolean> {
  const t = env.REPORTS_TOKEN?.trim() ?? "";
  return t.length >= MIN_TOKEN && safeEqual(typed, t);
}

function b64url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(keyBytes: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(message));
}

async function signature(env: AdminEnv, token: string, exp: number): Promise<string> {
  const secret = env.AUTH_SECRET?.trim() || env.IP_HASH_SECRET?.trim() || env.SITE_PASSWORD || "";
  const key = await hmac(enc.encode(SALT), `${secret}\0${token}`);
  return b64url(await hmac(key, `admin.v1.${exp}`));
}

export async function signAdminCookie(env: AdminEnv, maxAgeSeconds = ADMIN_MAX_AGE_S, now = Date.now()): Promise<string> {
  const token = adminToken(env);
  if (!token) throw new Error("ADMIN_TOKEN is not configured");
  const exp = Math.floor(now / 1000) + maxAgeSeconds;
  return `${exp}.${await signature(env, token, exp)}`;
}

export async function verifyAdminCookie(env: AdminEnv, value: string | undefined | null, now = Date.now()): Promise<boolean> {
  const token = adminToken(env);
  if (!token || !value) return false;
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{20,100})$/.exec(value);
  if (!m) return false;
  const exp = Number(m[1]);
  if (!Number.isFinite(exp) || exp * 1000 < now) return false;
  return safeEqual(m[2], await signature(env, token, exp));
}

/** True when the request carries a valid admin cookie. Reads the Cookie header only: never the URL or other headers. */
export async function adminFromRequest(req: Request, env: AdminEnv = process.env, now = Date.now()): Promise<boolean> {
  const header = req.headers.get("cookie");
  if (!header) return false;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    // A stray same-named cookie sent first must not hide the real one: any valid copy counts.
    if (i > 0 && part.slice(0, i).trim() === ADMIN_COOKIE && (await verifyAdminCookie(env, part.slice(i + 1).trim(), now))) return true;
  }
  return false;
}

/**
 * Admin sign-in attempts per 10 minutes in the shared store: 10 per visitor, 100 for everyone together (a wrong
 * token costs the attacker an attempt whether or not it was right). Without a store the per-server limit in the route applies.
 */
export async function adminAttemptAllowed(ip: string): Promise<boolean> {
  const kv = sharedKv();
  if (!kv) return true;
  const bucket = Math.floor(Date.now() / 600_000);
  const mine = `aa:adminlogin:${bucket}:${hashIp(ip)}`;
  const all = `aa:adminlogin:${bucket}:all`;
  const r = await kv.pipeline([["INCR", mine], ["EXPIRE", mine, 900], ["INCR", all], ["EXPIRE", all, 900]]);
  if (!r) return true;
  return Number(r[0]) <= 10 && Number(r[2]) <= 100;
}
