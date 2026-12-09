/**
 * "Is this wrong?" reports, filed from the thumbs-down form on a written answer (app/api/feedback).
 *
 * A report holds what the visitor typed (emails, phones and ID numbers removed, lengths capped) plus the question,
 * the answer, the pages it cited, language, place, commit and time. No IP, nothing else about the visitor. Everything
 * in it is untrusted text: it is stored and shown as plain text, never run, never followed as an instruction.
 *
 * Disputes: a report that carries a valid `ref` (issued by this server with the answer, so a made-up one is refused)
 * marks that answer "disputed" until every report on it is fixed or rejected. /api/ask then skips the answer cache and
 * the FAQ entry for it, so the same answer isn't served again while it is being checked.
 *
 * Store: the shared store when configured (lib/kv.ts), else this server's memory (local dev, tests).
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { sharedKv, type Cmd, type Kv } from "@/lib/kv";
import { redact, stripInvisible } from "@/lib/redact";

export const REASONS = ["wrong_info", "outdated", "wrong_office", "not_answered", "wrong_language", "other"] as const;
export type Reason = (typeof REASONS)[number];
export const STATUSES = ["open", "fixed", "rejected"] as const;
export type ReportStatus = (typeof STATUSES)[number];
const LANGS = ["en", "fr", "ar", "dz"];

export interface ReportDraft {
  reason: Reason;
  /** What the visitor typed (optional), and the page they say is right (optional). */
  text?: string;
  link?: string;
  question: string;
  answer: string;
  sources: { title: string; url: string }[];
  lang?: string;
  place?: string;
  /** Signed reference to the answer that was shown (see issueRef); only a valid one disputes the answer. */
  ref?: string;
}
/** A stored report keeps the dispute `member` its ref stood for (the signed ref itself is not stored). */
export interface Report extends Omit<ReportDraft, "ref"> {
  id: string;
  member?: string;
  at: string;
  version: string;
  status: ReportStatus;
  note?: string;
  closedAt?: string;
  /** Set by Reopen, so the Notion sync knows the reopen is newer than a closed row. */
  reopenedAt?: string;
}

const LIMITS = { question: 500, answer: 4000, text: 1000, place: 120, title: 200, url: 300, sources: 10 };
const clean = (v: unknown, n: number) => (typeof v === "string" ? redact(stripInvisible(v).trim().slice(0, n)).text : "");

/** A plain https URL without credentials, spaces or personal data in it; otherwise undefined. */
function cleanUrl(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (s.length > LIMITS.url || /\s/.test(s) || !/^https:\/\//i.test(s)) return undefined;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return undefined;
  } catch {
    return undefined;
  }
  return redact(s).removed ? undefined : s;
}

/** Turns the posted JSON into a safe draft. Nothing is taken from it except the fields below. */
export function sanitizeReport(j: Record<string, unknown>): ReportDraft {
  const reason = REASONS.find((r) => r === j.reason) ?? "other";
  const sources = (Array.isArray(j.sourceList) ? j.sourceList : [])
    .map((s) => {
      const o = (s ?? {}) as Record<string, unknown>;
      const url = cleanUrl(o.url);
      return url ? { title: clean(o.title, LIMITS.title), url } : null;
    })
    .filter((s): s is { title: string; url: string } => s !== null)
    .slice(0, LIMITS.sources);
  return {
    reason,
    text: clean(j.comment ?? j.text, LIMITS.text) || undefined,
    link: cleanUrl(j.link),
    question: clean(j.question, LIMITS.question),
    answer: clean(j.answer, LIMITS.answer),
    sources,
    lang: LANGS.includes(String(j.lang)) ? String(j.lang) : undefined,
    place: clean(j.place, LIMITS.place) || undefined,
    ref: typeof j.ref === "string" && j.ref.length <= 120 ? j.ref : undefined,
  };
}

// ── refs ────────────────────────────────────────────────────────────────────────────────────────────────

type Env = Record<string, string | undefined>;
const refSecret = (env: Env) => env.IP_HASH_SECRET || env.AUTH_SECRET || env.SITE_PASSWORD || "";
const refSig = (member: string, env: Env) => createHmac("sha256", `aa-ref:${refSecret(env)}`).update(member).digest("base64url").slice(0, 16);

/** The dispute key of a cached answer (`q:…`): the question, language and office, but not the deploy, so a dispute survives deploys. */
export const answerMember = (key: string) => `q:${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
export const faqMember = (id: string) => `faq:${id}`;

/**
 * `<member>.<signature>`: what the page gets with an answer and sends back with a report. Undefined when no secret is
 * configured (a key anyone can read in the repo would let anyone dispute any answer): reports are then stored, not disputed.
 */
export const issueRef = (member: string, env: Env = process.env): string | undefined => (refSecret(env) ? `${member}.${refSig(member, env)}` : undefined);

/** The member a ref stands for, or null when it was not issued by this server. */
export function checkRef(ref: unknown, env: Env = process.env): string | null {
  if (typeof ref !== "string" || !refSecret(env)) return null;
  const i = ref.lastIndexOf(".");
  if (i < 1) return null;
  const member = ref.slice(0, i);
  const a = Buffer.from(ref.slice(i + 1));
  const b = Buffer.from(refSig(member, env));
  return a.length === b.length && timingSafeEqual(a, b) ? member : null;
}

// ── store ───────────────────────────────────────────────────────────────────────────────────────────────

const REPORT_TTL_S = 180 * 24 * 60 * 60;
const MAX_LIST = 1000;
const READ_BATCH = 100;
const DISPUTED_KEY = "aa:disputed";
const INDEX_KEY = "aa:rep:index";
const repKey = (id: string) => `aa:rep:${id}`;

// Memory fallback (no shared store: local dev, tests). Kept on globalThis because `next dev` bundles the page and the
// API routes separately, and they must see the same reports.
interface Mem { reports: Map<string, Report>; order: string[]; disputed: Set<string>; cache: { at: number; set: Set<string> } | null }
const g = globalThis as unknown as { __aaReports?: Mem };
const fresh = (): Mem => ({ reports: new Map(), order: [], disputed: new Set(), cache: null }); // order: newest first
const mem = () => (g.__aaReports ??= fresh());

export function resetReports() {
  g.__aaReports = fresh();
}

const parse = (v: unknown): Report | null => {
  try {
    const r = JSON.parse(String(v)) as Report;
    return r && typeof r.id === "string" && STATUSES.includes(r.status) ? r : null;
  } catch {
    return null;
  }
};

async function loadAll(kv: Kv | null): Promise<Report[]> {
  if (!kv) return mem().order.map((id) => mem().reports.get(id)!).filter(Boolean);
  const ids = await read(kv, [["LRANGE", INDEX_KEY, 0, MAX_LIST - 1]]);
  const list = Array.isArray(ids[0]) ? [...new Set(ids[0] as string[])] : [];
  const rows: unknown[] = [];
  // In small batches: a full list is several MB, too much for one request's size and time limits.
  for (let i = 0; i < list.length; i += READ_BATCH) rows.push(...(await read(kv, list.slice(i, i + READ_BATCH).map((id) => ["GET", repKey(id)]))));
  return rows.map(parse).filter((r): r is Report => r !== null);
}

/** A store that doesn't answer is an error, never an empty list. */
async function read(kv: Kv, cmds: Cmd[]): Promise<unknown[]> {
  const r = await kv.pipeline(cmds, { critical: true });
  if (!r) throw new Error("Shared store did not answer");
  return r;
}

/** Dispute members for the answer cache and the FAQ. Cached 30 s per server; a store failure keeps the last known set. */
export async function disputedMembers(now = Date.now()): Promise<Set<string>> {
  const kv = sharedKv();
  if (!kv) return mem().disputed;
  const disputedCache = mem().cache;
  if (disputedCache && now - disputedCache.at < 30_000) return disputedCache.set;
  const r = await kv.pipeline([["SMEMBERS", DISPUTED_KEY]]).catch(() => null);
  const set = Array.isArray(r?.[0]) ? new Set(r[0] as string[]) : (disputedCache?.set ?? new Set<string>());
  mem().cache = { at: now, set };
  return set;
}

export async function fileReport(draft: ReportDraft, now = Date.now(), env: Env = process.env): Promise<Report> {
  const member = checkRef(draft.ref, env); // a ref that wasn't issued here counts for nothing
  const { ref: _ref, ...rest } = draft;
  void _ref;
  const report: Report = {
    ...rest,
    ...(member ? { member } : {}),
    id: `r${now.toString(36)}${randomUUID().replace(/-/g, "").slice(0, 6)}`,
    at: new Date(now).toISOString(),
    version: (env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7),
    status: "open",
  };
  const kv = sharedKv();
  if (!kv) {
    mem().reports.set(report.id, report);
    mem().order.unshift(report.id);
    for (const old of mem().order.splice(500)) mem().reports.delete(old); // bounded without a store
    if (member) mem().disputed.add(member);
    return report;
  }
  const written = await kv.pipeline([
    ["SET", repKey(report.id), JSON.stringify(report), "EX", REPORT_TTL_S],
    ["LPUSH", INDEX_KEY, report.id],
    ["LTRIM", INDEX_KEY, 0, MAX_LIST - 1],
    ...(member ? [["SADD", DISPUTED_KEY, member]] : []),
  ], { critical: true }); // a slow store must not lose a report
  if (!written) throw new Error("Shared store did not confirm the report write");
  if (member) mem().disputed.add(member);
  mem().cache = null;
  return report;
}

/** Newest first, optionally only one status. */
export async function listReports(status?: ReportStatus): Promise<Report[]> {
  const all = await loadAll(sharedKv());
  return status ? all.filter((r) => r.status === status) : all;
}

/** Sets a report's status (and a short note). A dispute ends when no open report is left on that answer. */
export async function setReportStatus(id: string, status: ReportStatus, note?: string): Promise<Report | null> {
  if (!STATUSES.includes(status) || !/^r[a-z0-9]{4,30}$/.test(id)) return null;
  const kv = sharedKv();
  const all = await loadAll(kv);
  // A report older than the newest 1000 is no longer in the list but is still stored: it must stay closable.
  let report = all.find((r) => r.id === id) ?? null;
  if (!report && kv) report = parse((await read(kv, [["GET", repKey(id)]]))[0]);
  if (!report) return null;
  report.status = status;
  report.note = note ? clean(note, 500) || undefined : status === "open" ? undefined : report.note;
  report.closedAt = status === "open" ? undefined : new Date().toISOString();
  report.reopenedAt = status === "open" ? new Date().toISOString() : undefined;
  const member = report.member;
  const stillOpen = member ? status === "open" || all.some((r) => r.status === "open" && r.member === member && r.id !== id) : false;
  if (kv) {
    const written = await kv.pipeline(
      [["SET", repKey(id), JSON.stringify(report), "EX", REPORT_TTL_S], ...(member ? [[stillOpen ? "SADD" : "SREM", DISPUTED_KEY, member]] : [])],
      { critical: true },
    );
    if (!written) throw new Error("Shared store did not confirm the status change");
  } else {
    mem().reports.set(id, report);
  }
  if (member) {
    if (stillOpen) mem().disputed.add(member);
    else mem().disputed.delete(member);
  }
  mem().cache = null;
  return report;
}

/** Reports per day: 10 per visitor (hashed address) and 300 in all, counted in the shared store. Without one, the per-minute limit in the route is the only one. */
export async function reportAllowed(ipHash: string, now = Date.now()): Promise<boolean> {
  const kv = sharedKv();
  if (!kv) return true;
  const d = new Date(now).toISOString().slice(0, 10);
  const mine = `aa:replimit:${d}:${ipHash}`;
  const all = `aa:replimit:${d}:all`;
  const a = await kv.pipeline([["INCR", mine], ["EXPIRE", mine, 172800]]);
  if (!a) return true;
  if (Number(a[0]) > 10) return false; // a visitor over their own limit doesn't use up the shared total
  const b = await kv.pipeline([["INCR", all], ["EXPIRE", all, 172800]]);
  return !b || Number(b[0]) <= 300;
}
