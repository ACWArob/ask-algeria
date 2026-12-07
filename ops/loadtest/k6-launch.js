/**
 * Launch-day load test (LAUNCH-DAY.md, "Load test"). FREE PATHS ONLY: run it against a preview deployed with
 * MOCK_LLM=1 and a dummy ANTHROPIC_API_KEY (see the runbook), never against production.
 *
 * One iteration = one visitor question: a page view (home or a guide), a free search, and in 32% of cases a written
 * answer (mocked). Rates model the launch peak: ~2,000 people on the site, a question every ~2 minutes each
 * ≈ 17 questions/s; the "spike" stage doubles that.
 *
 *   BASE=https://<preview>.vercel.app SITE_PASSWORD=<the preview's> [VERCEL_BYPASS=…] [PEAK=17] k6 run ops/loadtest/k6-launch.js
 */
import http from "k6/http";
import { check } from "k6";
import { Counter, Trend } from "k6/metrics";

const BASE = (__ENV.BASE || "").replace(/\/+$/, "");
const PEAK = Number(__ENV.PEAK || 17);
const ASK_SHARE = Number(__ENV.ASK_SHARE || 0.32);
const QUESTIONS = JSON.parse(open("../../qa/warmup-questions.json"));
const PAGES = ["/", "/services/passport", "/services/birth-12s", "/services/civil-status", "/services/criminal-record", "/services/nationality", "/services/consular-registration", "/services/national-service", "/services/cnas", "/services/aadl", "/embassies", "/directory"];

const pageMs = new Trend("page_ms", true);
const searchMs = new Trend("search_ms", true);
const askFirstByteMs = new Trend("ask_first_byte_ms", true);
const askMs = new Trend("ask_ms", true);
const askOutcome = new Counter("ask_outcomes");

export const options = {
  scenarios: {
    launch: {
      executor: "ramping-arrival-rate",
      startRate: 2,
      timeUnit: "1s",
      preAllocatedVUs: 200,
      maxVUs: 1500,
      stages: [
        { target: PEAK, duration: "1m" }, // ramp to the expected peak
        { target: PEAK, duration: "3m" }, // hold
        { target: PEAK * 2, duration: "30s" }, // ministry repost spike
        { target: PEAK * 2, duration: "1m" },
        { target: 0, duration: "30s" },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    search_ms: ["p(95)<1500"],
    page_ms: ["p(95)<2000"],
    ask_first_byte_ms: ["p(95)<3000"],
  },
};

const baseHeaders = __ENV.VERCEL_BYPASS ? { "x-vercel-protection-bypass": __ENV.VERCEL_BYPASS } : {};

export function setup() {
  if (!BASE) throw new Error("BASE is required");
  // Free paths only: /api/health shows ai.access null only in mock mode (or with no key). Anything else: stop.
  const h = http.get(`${BASE}/api/health`, { headers: baseHeaders });
  const access = h.status === 200 ? JSON.parse(h.body).ai.access : "unreachable";
  if (access !== null) throw new Error(`target is not in mock mode (ai.access=${access}); refusing to run`);
  if (!__ENV.SITE_PASSWORD) return { session: "" };
  const r = http.post(`${BASE}/api/login`, JSON.stringify({ password: __ENV.SITE_PASSWORD }), { headers: { ...baseHeaders, "Content-Type": "application/json" }, redirects: 0 });
  const c = r.cookies.aa_session && r.cookies.aa_session[0];
  if (!c) throw new Error(`login failed: HTTP ${r.status}`);
  return { session: c.value };
}

const sid = () => Array.from({ length: 22 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 62)]).join("");
const vuSid = {};

export default function visitor(data) {
  // One visitor session per VU (the aa_sid cookie the site would set), all behind this one IP: like CGNAT.
  vuSid[__VU] = vuSid[__VU] || sid();
  const cookie = `${data.session ? `aa_session=${data.session}; ` : ""}aa_sid=${vuSid[__VU]}`;
  const headers = { ...baseHeaders, Cookie: cookie };
  const item = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];

  const page = http.get(`${BASE}${PAGES[Math.floor(Math.random() * PAGES.length)]}`, { headers, tags: { name: "page" } });
  pageMs.add(page.timings.duration);
  check(page, { "page 200": (r) => r.status === 200 });

  const body = JSON.stringify({ question: item.q, lang: item.lang });
  const search = http.post(`${BASE}/api/search`, body, { headers: { ...headers, "Content-Type": "application/json" }, tags: { name: "search" } });
  searchMs.add(search.timings.duration);
  check(search, { "search 200": (r) => r.status === 200 });

  if (Math.random() < ASK_SHARE) {
    const ask = http.post(`${BASE}/api/ask`, body, { headers: { ...headers, "Content-Type": "application/json" }, tags: { name: "ask" } });
    askFirstByteMs.add(ask.timings.waiting);
    askMs.add(ask.timings.duration);
    const text = ask.body || "";
    const nl = text.indexOf("\n");
    let meta = {};
    try {
      meta = JSON.parse(text.slice(0, nl));
    } catch (_) {
      /* not a meta line */
    }
    const outcome = ask.status !== 200 ? `http_${ask.status}` : meta.refused ? "refused" : meta.paused || text.includes("\u0000PAUSED") ? "paused" : (meta.chips || []).length ? "clarify" : text.includes("\u0000ERROR") ? "error" : "answered";
    askOutcome.add(1, { outcome });
    check(ask, { "ask 200, no error": (r) => r.status === 200 && !text.includes("\u0000ERROR") });
  }
}
