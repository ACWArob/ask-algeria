/** The Telegram watchdog (ops/monitor/health-watch.sh) in dry-run mode: one alert per problem, no repeats, a recovery note. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let server: Server;
let url = "";
let body: object = {};
beforeAll(async () => {
  server = createServer((_, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/health`;
});
afterAll(() => server.close());

const healthy = { ok: true, search: "ok", store: "ok", ai: { status: "ok", paused: null, busy: null } };
/** Async: the script's curl talks to the test server in this same process. */
async function run(state: string) {
  const r = await promisify(execFile)("bash", ["ops/monitor/health-watch.sh"], {
    env: { ...process.env, HOME: tmpdir(), WATCH_URL: url, WATCH_STATE: state, WATCH_DRY_RUN: "1", WATCH_SLOW_MS: "600000" },
  });
  return r.stdout.trim();
}

describe("watchdog alerts", () => {
  it("alerts once when the AI credit runs out, stays quiet, then says recovered", async () => {
    const state = join(mkdtempSync(join(tmpdir(), "watch-")), "state");
    body = healthy;
    expect(await run(state)).toBe("");
    body = { ...healthy, ai: { status: "failing", lastError: "credit", paused: "provider_credit", busy: null } };
    const first = await run(state);
    expect(first).toContain("WOULD SEND: Ask Algeria ALERT");
    expect(first).toContain("AI credit used up");
    expect(first).toContain("free search still works");
    expect(await run(state)).toBe(""); // same problem: no second message
    expect(await run(state)).toBe("");
    body = healthy;
    expect(await run(state)).toContain("recovered");
    expect(await run(state)).toBe("");
  });

  it("alerts when the shared store is down (quota used up) while the site and free search are fine", async () => {
    const state = join(mkdtempSync(join(tmpdir(), "watch-")), "state");
    body = { ...healthy, store: "down" };
    const out = await run(state);
    expect(out).toContain("shared store (Upstash) down or over its quota");
    expect(out).not.toContain("site DOWN");
    expect(await run(state)).toBe("");
  });

  it("alerts once when the provider is rate-limiting or timing out (degraded), not on every check", async () => {
    const state = join(mkdtempSync(join(tmpdir(), "watch-")), "state");
    body = { ...healthy, ai: { status: "ok", paused: null, busy: null, degraded: "timeout" } };
    const first = await run(state);
    expect(first).toContain("AI provider is timing out");
    expect(first).toContain("free search still works");
    expect(await run(state)).toBe("");
    body = { ...healthy, ai: { status: "ok", paused: null, busy: null, degraded: "rate_limit" } };
    expect(await run(state)).toContain("rate-limiting");
  });
});
