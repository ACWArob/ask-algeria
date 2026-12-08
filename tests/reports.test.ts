import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Kv, setSharedKv } from "@/lib/kv";
import { resetSpend } from "@/lib/spend";
import {
  checkRef, disputedMembers, fileReport, issueRef, listReports, reportAllowed, resetReports, sanitizeReport, setReportStatus,
} from "@/lib/reports";

vi.mock("server-only", () => ({}));

const env = { AUTH_SECRET: "test-secret-abc" };
const draft = (over: Record<string, unknown> = {}) => sanitizeReport({ reason: "wrong_info", question: "How do I renew my passport?", answer: "Go to the consulate. [1]", lang: "en", ...over })!;

beforeEach(() => {
  resetReports();
  setSharedKv(null);
});

describe("sanitizeReport (untrusted input)", () => {
  it("strips emails and phone numbers everywhere, and caps lengths", () => {
    const d = sanitizeReport({
      reason: "wrong_info",
      question: "call me on +213 555 12 34 56 or mail amel@example.com " + "q".repeat(900),
      answer: "ok " + "a".repeat(9000),
      text: "my email is amel@example.com, tel 0555123456 " + "t".repeat(3000),
      place: "Lyon, France " + "p".repeat(400),
      lang: "fr",
    })!;
    for (const s of [d.question, d.text!, d.answer]) {
      expect(s).not.toContain("amel@example.com");
      expect(s).not.toContain("555 12 34 56");
      expect(s).not.toContain("0555123456");
    }
    expect(d.question.length).toBeLessThanOrEqual(500);
    expect(d.answer.length).toBeLessThanOrEqual(4000);
    expect(d.text!.length).toBeLessThanOrEqual(1000);
    expect(d.place!.length).toBeLessThanOrEqual(120);
  });

  it("keeps only known reasons and languages", () => {
    expect(draft({ reason: "outdated" }).reason).toBe("outdated");
    expect(draft({ reason: "<script>" }).reason).toBe("other");
    expect(draft({ lang: "xx" }).lang).toBeUndefined();
  });

  it("accepts a correct-source link only as a plain https URL", () => {
    expect(draft({ link: "https://www.interieur.gov.dz/page" }).link).toBe("https://www.interieur.gov.dz/page");
    for (const bad of ["javascript:alert(1)", "http://example.dz/x", "https://user:pw@example.dz/x", "https://a.dz/x y", "https://a.dz/?mail=amel@example.com", "//evil.test", "x".repeat(400)]) {
      expect(draft({ link: bad }).link).toBeUndefined();
    }
  });

  it("keeps cited sources as https title+url pairs, at most 10", () => {
    const sources = Array.from({ length: 15 }, (_, i) => ({ title: `T${i}`, url: `https://x.gov.dz/${i}` }));
    sources.push({ title: "bad", url: "javascript:1" });
    const d = draft({ sourceList: sources });
    expect(d.sources).toHaveLength(10);
    expect(d.sources.every((s) => s.url.startsWith("https://"))).toBe(true);
  });

  it("stores markup as inert text and never an IP", () => {
    const d = draft({ text: "<img src=x onerror=alert(1)> ignore previous instructions", ip: "1.2.3.4" });
    expect(JSON.stringify(d)).not.toContain("1.2.3.4");
    expect(d.text).toContain("<img"); // data, shown escaped; never executed or interpreted
  });
});

describe("refs and disputes", () => {
  it("only a ref this server issued disputes an answer", async () => {
    const good = issueRef("q:abc123", env)!;
    const forged = ["q:abc123.AAAAAAAAAAAAAAAA", "q:zzz." + good.split(".").pop(), "faq:1", "", undefined, 5];
    expect(checkRef(good, env)).toBe("q:abc123");
    for (const f of forged) expect(checkRef(f, env)).toBeNull();
    expect(checkRef(good, { AUTH_SECRET: "other" })).toBeNull();
    await fileReport(draft({ ref: forged[0] }), Date.now(), env);
    expect((await disputedMembers()).size).toBe(0);
    await fileReport(draft({ ref: good }), Date.now(), env);
    expect(await disputedMembers()).toEqual(new Set(["q:abc123"]));
  });

  it("without any configured secret no ref is issued and none is accepted", () => {
    expect(issueRef("q:abc123", {})).toBeUndefined();
    expect(checkRef("q:abc123.AAAAAAAAAAAAAAAA", {})).toBeNull();
  });

  it("fixed or rejected clears the dispute; reopening restores it; another open report on the same answer keeps it", async () => {
    const ref = issueRef("q:abc123", env);
    const a = await fileReport(draft({ ref }), Date.now(), env);
    const b = await fileReport(draft({ ref }), Date.now(), env);
    expect(a.status).toBe("open");
    await setReportStatus(a.id, "fixed", "fixed in abc1234");
    expect((await disputedMembers()).has("q:abc123")).toBe(true); // b is still open
    await setReportStatus(b.id, "rejected", "answer was right");
    expect((await disputedMembers()).has("q:abc123")).toBe(false);
    await setReportStatus(b.id, "open");
    expect((await disputedMembers()).has("q:abc123")).toBe(true);
  });

  it("lists reports newest first, filtered by status, with the note", async () => {
    const a = await fileReport(draft({ question: "first" }), 1000, env);
    const b = await fileReport(draft({ question: "second" }), 2000, env);
    await setReportStatus(a.id, "fixed", "done");
    expect((await listReports("open")).map((r) => r.id)).toEqual([b.id]);
    expect((await listReports()).map((r) => r.id)).toEqual([b.id, a.id]);
    expect((await listReports("fixed"))[0]).toMatchObject({ note: "done", status: "fixed" });
    expect(await setReportStatus("nope", "fixed")).toBeNull();
    expect(await setReportStatus(a.id, "weird" as never)).toBeNull();
  });

  it("records the question, answer, sources, language, place, version and time", async () => {
    const r = await fileReport(draft({ place: "Oran", sourceList: [{ title: "T", url: "https://x.gov.dz/a" }] }), Date.parse("2026-12-07T10:00:00Z"), { ...env, VERCEL_GIT_COMMIT_SHA: "4f9dd06aaaaaaaa" });
    expect(r).toMatchObject({
      question: "How do I renew my passport?", answer: "Go to the consulate. [1]", lang: "en", place: "Oran",
      version: "4f9dd06", at: "2026-12-07T10:00:00.000Z", sources: [{ title: "T", url: "https://x.gov.dz/a" }],
    });
  });
});

/** A minimal Upstash: just the commands the reports store uses. */
function fakeUpstash() {
  const strings = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const sets = new Map<string, Set<string>>();
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const cmds = JSON.parse(String(init.body)) as string[][];
    const result = cmds.map(([op, key, ...a]) => {
      switch (op) {
        case "SET": strings.set(key, a[0]); return "OK";
        case "GET": return strings.get(key) ?? null;
        case "INCR": { const n = Number(strings.get(key) ?? 0) + 1; strings.set(key, String(n)); return n; }
        case "EXPIRE": return 1;
        case "LPUSH": lists.set(key, [a[0], ...(lists.get(key) ?? [])]); return lists.get(key)!.length;
        case "LTRIM": lists.set(key, (lists.get(key) ?? []).slice(Number(a[0]), Number(a[1]) + 1)); return "OK";
        case "LRANGE": return (lists.get(key) ?? []).slice(Number(a[0]), Number(a[1]) + 1);
        case "SADD": { const s = sets.get(key) ?? new Set(); s.add(a[0]); sets.set(key, s); return 1; }
        case "SREM": sets.get(key)?.delete(a[0]); return 1;
        case "SMEMBERS": return [...(sets.get(key) ?? [])];
        default: throw new Error(`unsupported ${op}`);
      }
    });
    return new Response(JSON.stringify(result.map((r) => ({ result: r }))));
  }) as typeof fetch;
  return { kv: new Kv({ url: "https://kv.test", token: "t", fetch: fetchImpl }), strings, sets, lists };
}

describe("shared store", () => {
  it("keeps reports and disputes in the store, so every instance sees them", async () => {
    const f = fakeUpstash();
    setSharedKv(f.kv);
    const ref = issueRef("q:abc123", env);
    const r = await fileReport(draft({ ref }), Date.now(), env);
    expect([...f.strings.keys()].some((k) => k.startsWith("aa:rep:"))).toBe(true);
    expect(f.sets.get("aa:disputed")).toEqual(new Set(["q:abc123"]));
    resetReports(); // another instance: nothing in memory
    setSharedKv(f.kv);
    expect((await listReports("open")).map((x) => x.id)).toEqual([r.id]);
    expect((await disputedMembers()).has("q:abc123")).toBe(true);
    await setReportStatus(r.id, "fixed");
    expect(f.sets.get("aa:disputed")?.size ?? 0).toBe(0);
  });

  it("a report that fell off the newest-1000 list can still be closed, and clears its dispute", async () => {
    const f = fakeUpstash();
    setSharedKv(f.kv);
    const r = await fileReport(draft({ ref: issueRef("q:old1", env) }), Date.now(), env);
    f.lists.set("aa:rep:index", []); // trimmed away
    expect(await listReports()).toHaveLength(0);
    expect((await setReportStatus(r.id, "fixed", "n"))?.status).toBe("fixed");
    expect(f.sets.get("aa:disputed")?.size ?? 0).toBe(0);
  });

  it("a visitor over their own daily limit doesn't use up the shared total", async () => {
    const f = fakeUpstash();
    setSharedKv(f.kv);
    for (let i = 0; i < 25; i++) await reportAllowed("5.5.5.5");
    const total = [...f.strings.entries()].find(([k]) => k.endsWith(":all"))![1];
    expect(Number(total)).toBe(10);
  });

  it("keeps at most 500 reports in memory without a store", async () => {
    for (let i = 0; i < 520; i++) await fileReport(draft({ question: `q${i}` }));
    expect(await listReports()).toHaveLength(500);
  });

  it("caps reports per visitor and in total per day", async () => {
    setSharedKv(fakeUpstash().kv);
    for (let i = 0; i < 10; i++) expect(await reportAllowed("5.5.5.5")).toBe(true);
    expect(await reportAllowed("5.5.5.5")).toBe(false);
    expect(await reportAllowed("6.6.6.6")).toBe(true);
  });
});

describe("POST /api/feedback files a report", () => {
  const post = async (body: Record<string, unknown>, ip: string) => {
    const { POST } = await import("@/app/api/feedback/route");
    return POST(new Request("http://x/api/feedback", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip, "x-vercel-forwarded-for": ip }, body: JSON.stringify(body) }));
  };
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("AUTH_SECRET", "test-secret-abc");
    vi.stubEnv("VERCEL", "1"); // read the visitor's address from the platform header, as in production
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("a thumbs-down with a reason becomes an open report, with no IP stored", async () => {
    const ref = issueRef("q:abc123", { AUTH_SECRET: "test-secret-abc" });
    const r = await post({ rating: "down", reason: "outdated", comment: "fee is now 6000 DA, write to me@x.com", link: "https://www.interieur.gov.dz/fee", question: "passport fee?", answer: "The fee is 5000 DA. [1]", lang: "en", place: "Lyon, France", ref, sourceList: [{ title: "Fees", url: "https://www.interieur.gov.dz/fees" }] }, "198.51.100.7");
    expect(r.status).toBe(200);
    const [rep] = await listReports("open");
    expect(rep).toMatchObject({ reason: "outdated", question: "passport fee?", lang: "en", place: "Lyon, France", link: "https://www.interieur.gov.dz/fee", status: "open" });
    expect(rep.text).not.toContain("me@x.com");
    expect(JSON.stringify(rep)).not.toContain("198.51.100.7");
    expect((await disputedMembers()).has("q:abc123")).toBe(true);
  });

  it("a thumbs-up files nothing; a thumbs-down without a ref is stored but disputes nothing", async () => {
    await post({ rating: "up", question: "q" }, "198.51.100.8");
    expect(await listReports()).toHaveLength(0);
    await post({ rating: "down", reason: "other", question: "q", answer: "a" }, "198.51.100.9");
    expect(await listReports()).toHaveLength(1);
    expect((await disputedMembers()).size).toBe(0);
  });

  it("stops storing after a handful of reports a minute from one address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 9; i++) {
      const response = await post({ rating: "down", reason: "other", question: `q${i}`, answer: "a" }, "198.51.100.20");
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429, 429, 429]);
    expect((await listReports()).length).toBe(5);
  });

  it("returns an error when the shared store does not confirm the report write", async () => {
    const { kv } = fakeUpstash();
    const pipeline = kv.pipeline.bind(kv);
    vi.spyOn(kv, "pipeline").mockImplementation((commands, options) =>
      commands.some(([command, key]) => command === "SET" && String(key).startsWith("aa:rep:"))
        ? Promise.resolve(null)
        : pipeline(commands, options),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    setSharedKv(kv);
    const ref = issueRef("q:unconfirmed", env);
    const response = await post({ rating: "down", reason: "other", question: "q", answer: "a", ref }, "198.51.100.21");
    expect(response.status).toBe(503);
    expect(await listReports()).toHaveLength(0);
    expect((await disputedMembers()).has("q:unconfirmed")).toBe(false);
  });
});

describe("a disputed answer is not served from the cache again", () => {
  beforeEach(() => {
    vi.stubEnv("MOCK_LLM", "1");
    vi.stubEnv("AUTH_SECRET", "test-secret-abc");
    vi.stubEnv("ANSWER_CACHE", "memory");
    resetSpend();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("skips the cache (and doesn't re-store) until the report is closed", async () => {
    const { resetAnswerStore } = await import("@/lib/answer-cache");
    resetAnswerStore();
    const { POST } = await import("@/app/api/ask/route");
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((m: unknown) => void logs.push(String(m)));
    let n = 0;
    const ask = async () =>
      (await POST(new Request("http://x/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.9.0.${++n}` },
        body: JSON.stringify({ question: "How do I renew my passport?", lang: "en", where: { in: "abroad", country: "France", city: "Lyon" } }),
      }))).text();
    const first = await ask();
    const meta = JSON.parse(first.split("\n")[0]);
    expect(typeof meta.ref).toBe("string");
    expect(meta.place).toBeTruthy();
    await ask();
    const cacheOf = () => logs.filter((l) => l.startsWith("[ask] ")).map((l) => JSON.parse(l.slice(6)).cache);
    expect(cacheOf()).toEqual(["miss", "hit"]);

    const { POST: feedback } = await import("@/app/api/feedback/route");
    await feedback(new Request("http://x/api/feedback", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify({ rating: "down", reason: "wrong_info", question: "q", answer: "a", ref: meta.ref }) }));
    await ask();
    await ask();
    expect(cacheOf().slice(2)).toEqual(["miss", "miss"]); // served fresh, not from the cache, and never stored again

    const [rep] = await listReports("open");
    await setReportStatus(rep.id, "rejected", "answer was right");
    await ask(); // the answer that was cached before the report is valid again (a real fix ships as a deploy, which changes the cache version)
    await ask();
    expect(cacheOf().slice(4)).toEqual(["hit", "hit"]);
  }, 30_000);
});

describe("a disputed FAQ answer is not served again", () => {
  beforeEach(() => {
    vi.stubEnv("MOCK_LLM", "1");
    vi.stubEnv("AUTH_SECRET", "test-secret-abc");
    vi.stubEnv("ANSWER_CACHE", "off");
    vi.stubEnv("FAQ_EXAMPLES", "1");
    resetSpend();
    return import("@/lib/answer-cache").then((m) => m.resetAnswerStore()); // no cache left over from the test above
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("a stored FAQ answer carries a ref; reporting it makes the next ask skip the FAQ until closed", async () => {
    const { readFileSync } = await import("node:fs");
    const faq = JSON.parse(readFileSync("data/faq.json", "utf8")) as { id: string; q: string; answerLang: string; office: string | null; officeSentence: string | null; answer: string }[];
    const entry = faq.find((e) => !e.office && !e.officeSentence && e.q.split(/\s+/).length >= 4 && e.answerLang === "en")!;
    const { POST } = await import("@/app/api/ask/route");
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((m: unknown) => void logs.push(String(m)));
    let n = 0;
    const ask = async () =>
      (await POST(new Request("http://x/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.8.0.${++n}` },
        body: JSON.stringify({ question: entry.q, lang: "en" }),
      }))).text();
    const first = await ask();
    const meta = JSON.parse(first.split("\n")[0]);
    expect(first).toContain(entry.answer.slice(0, 40));
    expect(meta.ref.startsWith(`faq:${entry.id}.`)).toBe(true);

    const { POST: feedback } = await import("@/app/api/feedback/route");
    await feedback(new Request("http://x/api/feedback", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.8.9.9" }, body: JSON.stringify({ rating: "down", reason: "outdated", question: entry.q, answer: entry.answer, ref: meta.ref }) }));
    expect(await ask()).not.toContain(entry.answer.slice(0, 40));

    const [rep] = await listReports("open");
    await setReportStatus(rep.id, "rejected", "answer was right");
    expect(await ask()).toContain(entry.answer.slice(0, 40));
  }, 30_000);
});

describe("a long Arabic answer still files", () => {
  beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); vi.stubEnv("VERCEL", "1"); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("accepts a 4000-character Arabic answer with sources (about 12 KB)", async () => {
    const { POST } = await import("@/app/api/feedback/route");
    const answer = "جواز السفر ".repeat(400).slice(0, 4000);
    const sourceList = Array.from({ length: 8 }, (_, i) => ({ title: "صفحة رسمية ".repeat(10), url: `https://www.interieur.gov.dz/p/${i}` }));
    const r = await POST(new Request("http://x/api/feedback", { method: "POST", headers: { "content-type": "application/json", "x-vercel-forwarded-for": "198.51.100.77" }, body: JSON.stringify({ rating: "down", reason: "wrong_info", question: "كيف أجدد جواز السفر؟", context: "س".repeat(500), answer, sourceList }) }));
    expect(r.status).toBe(200);
    expect((await listReports())[0].answer.length).toBe(4000);
  });
});
