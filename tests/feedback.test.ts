import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/feedback/route";

const req = (body: unknown, ip = "203.0.113.7") =>
  new Request("http://x/api/feedback", { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });

afterEach(() => vi.restoreAllMocks());

describe("contact us", () => {
  it("logs the message redacted, keeps the reply address only from its own field", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await POST(req({ kind: "contact", message: "Broken link on the status page, call me on +213 555 12 34 56", replyTo: "amel@example.com", lang: "fr" }));
    expect(r.status).toBe(200);
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[contact]"))!;
    const entry = JSON.parse(line.slice("[contact] ".length));
    expect(entry).toMatchObject({ kind: "contact", replyTo: "amel@example.com", lang: "fr" });
    expect(entry.message).toContain("Broken link");
    expect(entry.message).not.toContain("555 12 34 56");
  });

  it("refuses an empty message and drops a malformed reply address", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await POST(req({ kind: "contact", message: " " }, "203.0.113.8"))).status).toBe(400);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await POST(req({ kind: "contact", message: "Great site", replyTo: "not an email" }, "203.0.113.9"));
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[contact]"))!;
    expect(JSON.parse(line.slice(10)).replyTo).toBeUndefined();
  });

  it("answer feedback still needs a rating", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await POST(req({ comment: "x" }, "203.0.113.10"))).status).toBe(400);
  });
});

describe("webhook", () => {
  it("forwards contact messages with the shared key, and formulas defused", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response("ok"); }));
    vi.stubEnv("FEEDBACK_WEBHOOK_URL", "https://script.google.com/macros/s/x/exec");
    vi.stubEnv("FEEDBACK_WEBHOOK_KEY", "k123");
    const r = await POST(req({ kind: "contact", message: "=1+1 hello", replyTo: "a@b.co" }, "203.0.113.30"));
    expect(r.status).toBe(200);
    expect(sent[0]).toMatchObject({ kind: "contact", key: "k123", message: "'=1+1 hello", replyTo: "a@b.co" });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps the reply address and message out of the logs once the webhook has them", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    vi.stubEnv("FEEDBACK_WEBHOOK_URL", "https://script.google.com/macros/s/x/exec");
    await POST(req({ kind: "contact", message: "Please call back about my file", replyTo: "amel@example.com" }, "203.0.113.31"));
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[contact]"))!;
    expect(line).not.toContain("amel@example.com");
    expect(line).not.toContain("call back");
    expect(JSON.parse(line.slice(10))).toMatchObject({ kind: "contact", reply: true, delivered: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("still logs the whole message when the webhook fails, so it isn't lost", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("forbidden"))); // the script's answer to a wrong key
    vi.stubEnv("FEEDBACK_WEBHOOK_URL", "https://script.google.com/macros/s/x/exec");
    await POST(req({ kind: "contact", message: "Please call back about my file", replyTo: "amel@example.com" }, "203.0.113.32"));
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[contact]"))!;
    expect(JSON.parse(line.slice(10))).toMatchObject({ replyTo: "amel@example.com" });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
});

describe("contact abuse", () => {
  it("quietly drops honeypot posts and defuses spreadsheet formulas sent to the webhook", async () => {
    const { sheetSafe } = await import("@/lib/redact");
    expect(sheetSafe("=IMPORTXML(\"http://x\")")).toBe("'=IMPORTXML(\"http://x\")");
    expect(sheetSafe("hello")).toBe("hello");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await POST(req({ kind: "contact", message: "buy now", website: "spam.example" }, "203.0.113.20"));
    expect(r.status).toBe(200);
    expect(log.mock.calls.some((c) => String(c[0]).startsWith("[contact]"))).toBe(false);
  });
});
