import { NextResponse } from "next/server";
import { aiState, aiStatus, authErrorCounts, checkAiKey, creditPaused, isDegraded } from "@/lib/health";
import { anthropic } from "@/lib/llm";
import { isMock, MODELS } from "@/lib/config";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { searchChunks } from "@/lib/search";
import { corpusById } from "@/lib/corpus";
import { budgetState } from "@/lib/spend";
import { dailyMetrics } from "@/lib/metrics";
import { coolingDown, surgeOn } from "@/lib/surge";
import modelEval from "@/data/model-eval.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For the uptime monitor (.github/workflows/uptime.yml). Public on purpose (no password) but says nothing private:
 * is free search working (real query over the index), is the shared store reachable, is the AI answering, is it
 * paused, and (with ?days=7) daily usage counts. 200 when the site itself works; 503 when free search is broken.
 * No paid model call (only a free, cached key check), no visitor data, no spend figures.
 */
export async function GET(req: Request) {
  // Generous: the monitors and a person checking by hand share one connection; 120/min still stops a flood.
  if (!rateLimit(`health:${clientIp(req.headers)}`, 120).ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const started = Date.now();
  let search = false;
  let pages = 0;
  try {
    pages = corpusById().size;
    search = pages > 100 && searchChunks(["passeport biométrique renouvellement"], 3).length > 0;
  } catch (err) {
    console.error("[health] search failed:", err instanceof Error ? err.message : err);
  }
  const { over, store } = await budgetState();
  // Free access check, cached 10 min: an expired or rejected API key shows up before a visitor hits it.
  // Token counting is free and goes through the same permission as answers (listing models doesn't).
  const access =
    !isMock() && process.env.ANTHROPIC_API_KEY
      ? await checkAiKey(() =>
          anthropic().messages.countTokens({ model: MODELS.expand, messages: [{ role: "user", content: "ok" }] }, { timeout: 3000, maxRetries: 0 }),
        ).catch(() => "unknown" as const)
      : null;
  const ai = await aiState().catch(() => null);
  const aiNow = ai ? aiStatus(ai) : "ok";
  const paused = process.env.AI_DISABLED === "1" || process.env.AI_DISABLED === "true" ? "disabled" : ai && creditPaused(ai) ? "provider_credit" : over ? "daily_budget" : null;
  // ?eval=1: the DeepSeek-vs-Claude results from a build that ran scripts/build-eval.mjs (no keys, no visitor data).
  if (new URL(req.url).searchParams.get("eval") === "1") {
    return NextResponse.json(modelEval, { headers: { "Cache-Control": "no-store" } });
  }
  // ?days=N adds daily usage counts (no visitor data, no spend) for the metrics check.
  const days = Number(new URL(req.url).searchParams.get("days") ?? 0);
  const metrics = days > 0 ? await dailyMetrics(Math.min(days, 31)).catch(() => null) : undefined;
  const body = {
    ok: search,
    search: search ? "ok" : "failing",
    pages,
    store,
    ai: { status: aiNow, access, lastError: ai?.lastErrorKind ?? null, lastErrorAt: ai?.lastErrorAt ? new Date(ai.lastErrorAt).toISOString() : null, authErrors: ai ? authErrorCounts(ai) : null, credit: ai && creditPaused(ai) ? "exhausted" : null, paused, busy: coolingDown() ? "rate_limit" : null, degraded: ai ? isDegraded(ai) : null },
    surge: surgeOn(),
    version: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7),
    ms: Date.now() - started,
    ...(metrics !== undefined ? { metrics } : {}),
  };
  return NextResponse.json(body, { status: search ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
