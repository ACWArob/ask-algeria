# Launch day runbook

For the public launch after finals, when the Ministry of Communication reposts the site. Planning load: **100,000
visitors on day one, peaks of about 2,000 at once, about 5 questions each**, mostly on Algerian mobile networks, where
many people share one IP address (CGNAT). Expect a spike that cools off over the following days.

Day-one load in requests:

| Item | Count |
|---|---|
| Free searches (`/api/search`) | 500,000 |
| Written-answer requests (`/api/ask`). 32% of questions in our own test traffic; not a forecast | 160,000 |
| Page views, server-rendered (about 4 per visitor) | 400,000 |
| Peak: 2,000 people, one question every ~2 minutes each | ≈ 17 questions/s, ≈ 5–6 written answers/s, ≈ 300–350/min |

## 1. Bottlenecks (checked 2026-12-07)

| Limit | What it means at launch | Source |
|---|---|---|
| **Vercel plan.** The team `acwarobs-projects` shows plan **Pro** (`vercel teams ls`, 2026-12-07). Hobby includes 1M invocations, 4 h active CPU, 360 GB-h memory and 100 GB transfer a month, and Vercel "can pause a Hobby team that exceeds its included usage limits"; a paused team stays paused for about 30 days. Hobby is for personal, non-commercial use according to the [terms](https://vercel.com/legal/terms), cited in docs/cost.md (that wording wasn't found again on 2026-12-07). | Day one is about 1.1M invocations, more than Hobby's whole month, so Hobby would be paused on launch day. **Stay on Pro.** Check that it's a paid Pro plan and not a trial that ends before launch. | [fair use](https://vercel.com/docs/limits/fair-use-guidelines), [Hobby](https://vercel.com/docs/plans/hobby) |
| **Vercel Spend Management.** New Pro teams get a $200 on-demand budget, and a budget "can automatically pause production deployments". Usage is checked every few minutes. | A budget set to pause production would take the site down at peak. Set a notification-only budget, or one well above the estimate in section 6. | [spend management](https://vercel.com/docs/spend-management) |
| **Function duration and concurrency.** Fluid compute: 300 s default on Pro. `/api/ask` sets 60 s and stops answering at 25 s. Scaling is automatic; no published concurrency cap was found. | The load test at 2× peak showed no errors or throttling (section 4). | [limits](https://vercel.com/docs/limits) |
| **Pages aren't CDN-cached.** Every page reads the language cookie, so it renders per request, and Vercel's CDN doesn't cache responses that vary on `Cookie`. | It works: page p95 was 386 ms at 2× peak. But every page view is an invocation plus CPU. Moving the language into the URL (`/fr/...`) would make guides static. That's a large refactor, deliberately not done before launch. | [CDN cache](https://vercel.com/docs/caching/cdn-cache) |
| **Upstash Redis.** The free plan allows **500K commands a month**; past that, calls fail with `ERR max requests limit exceeded`. Pay-as-you-go is $0.20 per 100K commands, about 10K commands/s. | A written answer uses about 10 commands (cache, reports, busy gate, quota, holds, settle, cache write), so day one needs about 1.7–2M. **On the free plan, the store fails within hours, and written answers then turn off for everyone** (the guard fails closed). Check the plan of the database behind `KV_REST_API_URL` (Vercel → Storage → Upstash) and make sure it's pay-as-you-go or fixed. | [pricing](https://upstash.com/pricing/redis), [limit error](https://upstash.com/docs/redis/troubleshooting/max_requests_limit) |
| **Search index cold start.** `data/index.json` is 11 MB and is loaded once per new instance. | First requests on a cold instance took up to 4.7 s in the test. Warm requests: search p50 215 ms, p95 339 ms, including about 70 ms from the test server to `iad1`. | load test |
| **Haiku rate limits.** Tiers are now Start / Build / Scale. Haiku 5.5 on **Start: 4,000 RPM, 2M input TPM, 400K output TPM, $500/month spend cap.** There is also a **ramp limit**: "after a sharp increase in usage, requests can return a 429 … even while you're under" the limits (`ramp_limit_exceeded`). Cached input tokens don't count toward input TPM. | Peak is about 330 answers/min, roughly 2 calls each (rewrite + answer), at about 6,000 input tokens per answer: about 650 RPM and about 2M input TPM. **That's right at Start's input-TPM limit.** Surge mode caps answers at 200/min (about 1.2–1.4M input TPM) and handles 429s as "free answers only" (section 3). The $500 monthly cap is reached after 5 days at $100/day. Check the tier in Claude Console → Limits. | [rate limits](https://platform.claude.com/docs/en/api/rate-limits) |
| **$5 daily cap** (`AI_DAILY_BUDGET_USD=5` in production). | About $0.001 per written answer (docs/cost.md), so $5 ≈ 4,800 answers. At 5–6 answers/s that's **about 15 minutes of peak.** After that, written answers pause until 00:00 UTC (01:00 Algiers) with a clear notice; free search keeps working. | docs/cost.md |
| **Translations.** 10 per IP per day (40 in surge mode), 2 at once per IP. They share the daily budget. A 10-page PDF costs at most about $0.006. | Under CGNAT, 10 per IP per day runs out quickly, so surge raises it. Translations aren't behind BotID. | lib/surge.ts |
| **Bot checks (two layers).** (1) Vercel Firewall bot challenge on every path except `/api/health`: non-browser clients get HTTP 429 `x-vercel-mitigated: challenge` (TRIAGE.md). (2) BotID Basic (free) on `/api/ask`: anything unverified, or any check error, gets free search only. | Real phones pass both. Two risks. **Link previews:** when the Ministry posts the link, Facebook's and WhatsApp's crawlers must get through or the post shows no preview; test it (section 2). **BotID outage:** if BotID fails, everyone gets free search only. Watch `ask_blocked_bot`. | [BotID](https://vercel.com/docs/botid) |
| **Per-minute flood guard.** 20 asks and 60 searches per IP per minute, counted per server instance. | One carrier address can carry hundreds of people, so normal mode would refuse real users. Surge mode raises it to 120 and 300. | lib/surge.ts |

## 2. Before launch (Adam)

Nothing below has been changed. These are the billable or settings changes for you to make:

1. **Vercel plan:** keep Pro, and confirm it's paid, not a trial (Settings → Billing).
2. **Vercel Spend Management:** set the budget to notify only, or raise it to at least $300 with "pause production" off.
3. **Upstash:** switch the database to **pay-as-you-go** if it's on the free plan (about $4 on day one).
4. **Anthropic:** check the Haiku tier and the monthly cap (Console → Limits). Set the Console spend limit to what you're willing to pay for the month; it's the final ceiling above the app's own cap. If you plan to run surge at $100/day for several days, the Start tier's $500 monthly cap will stop answers.
5. **Vercel env (Production)**, then redeploy:

   | Variable | Value | Why |
   |---|---|---|
   | `SURGE_MODE` | `1` | Turns on every surge value below |
   | `SURGE_DAILY_BUDGET_USD` | `5` (default; the Dec 13 plan is the free $100 API credit, see LAUNCH-TONIGHT.md) | Claude budget per UTC day. Over $100 also needs `AI_BUDGET_OVERRIDE=1`. |
   | `ANSWER_CACHE_ACROSS_DEPLOYS` | `1` | A redeploy on launch day keeps the warmed cache |
   | `ANSWER_CACHE_TTL_MS` | `604800000` | Cached answers last 7 days instead of 24 hours |
   | `ADMIN_TOKEN` | 40+ random characters | Needed by the warm-up script. Not set in production today. |
   | `IP_HASH_SECRET` or `AUTH_SECRET` | random, if `PUBLIC_SITE=1` | Without one, a public site turns written answers off (lib/spend.ts) |

   Surge defaults (lib/surge.ts). Any `SURGE_*` variable overrides one value:

   | Setting | Normal | Surge | Variable |
   |---|---|---|---|
   | Daily budget (surge ignores `AI_DAILY_BUDGET_USD`) | $5 | $5 (ceiling $100) | `SURGE_DAILY_BUDGET_USD` |
   | Written answers per IP, hour / day | 15 / 60 | 120 / 600 | `SURGE_HOURLY_PER_IP`, `SURGE_DAILY_PER_IP` |
   | Written answers per session, hour / day | off | 10 / 30 | `SURGE_HOURLY_PER_SESSION`, `SURGE_DAILY_PER_SESSION` |
   | Written answers started per minute, all servers | no cap | 200 | `SURGE_AI_MAX_PER_MIN` (normal mode: `AI_MAX_PER_MIN`) |
   | Flood guard per IP per minute, ask / search | 20 / 60 | 120 / 300 | `SURGE_RATE_LIMIT_PER_MIN`, `SURGE_SEARCH_RATE_LIMIT_PER_MIN` |
   | Translations per IP per day | 10 | 40 | `SURGE_TRANSLATE_DAILY_PER_IP` |
   | On 429/529 from the provider | retry, then Sonnet | everyone gets free answers for the retry-after (5–120 s); no Sonnet | `FALLBACK_ON_BUSY=1` restores retries |

   The session is a random `aa_sid` cookie (HttpOnly, lasts until the browser closes, hashed before it's stored). It
   lets one person's limit run out without blocking everyone else behind the same carrier IP. Clearing the cookie
   gives a fresh session, but still inside the per-IP limit. Size `SURGE_AI_MAX_PER_MIN` to the tier: about
   (input TPM ÷ 7,000) answers a minute. That's 200 for Start (2M); Build (5M) can take about 600.
6. **Link previews:** paste the URL into the [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/)
   and send it in a WhatsApp chat. If there's no preview, allow verified bots in Vercel → Firewall (docs/seo.md).
7. **Warm the answer cache** after the last deploy (each question not yet cached is paid: about $0.25 for the list):
   - Production challenges scripts. Add a temporary Firewall custom rule: request header `x-aa-warmup` equals
     `<random>` → **Bypass**.
   - Run `ADMIN_TOKEN=… WARMUP_HEADER=<random> [SITE_PASSWORD=…] node scripts/warm-cache.mjs --base https://www.algeriagov.online --yes`.
     This uses the reviewed `data/warm-questions.json` list. Run without `--yes` for the plan and estimated cost.
     Pass `--list qa/warmup-questions.json` to use the broader launch list, which `--build` regenerates.
   - Run it twice. The second run should show p50 well under 1 s.
   - Questions that depend on where the person lives (passport, ID card…) ask "where do you live?" first and aren't
     cached. Free search answers them instantly anyway.
   - Delete the Firewall rule afterwards.
8. **Monitoring is already on** (section 5). Optionally add the UptimeRobot monitor from docs/monitoring.md as a
   second channel.

## 3. Free answers only, and degradation

What visitors see, from best to worst. None of these is an error page:

1. **Cached or "asked before" answer:** instant and free.
2. **Written answer:** Haiku, streamed.
3. **Busy** (provider 429/529 in surge mode, or this minute's `SURGE_AI_MAX_PER_MIN` reached): "Written answers are
   very busy right now, so for the moment you get the free answers only… Try again in a minute." The free results stay
   on screen, and the response carries `Retry-After`. A rate-limit pause uses nobody's allowance. When the per-minute
   cap is full, the visitor's one request is counted, because the cap counts only admitted requests so refused ones
   can't use up everyone's capacity.
4. **Budget reached:** "Written answers are paused until tomorrow because of high demand…" until 00:00 UTC.
5. **Per-person limit:** "You can ask again in N minutes…"
6. **Kill switch:** `AI_DISABLED=1` → "Written answers are switched off for now…"

Free search, guides, the embassy list and cached answers keep working in every case.

## 4. Load test (2026-12-07, free paths only)

The preview `ask-algeria-a96sw325g` was deployed with `MOCK_LLM=1`, a dummy `ANTHROPIC_API_KEY`, `BOTID=off`, a
throwaway password, `SURGE_MODE=1` and the per-IP caps lifted (all load came from one IP), using the real Upstash
store. k6 v2.4.0 ran from the kotrai server (us-west-2) with `ops/loadtest/k6-launch.js`. Each iteration was one page
view, one search, and in 32% of cases a mocked written answer. The ramp went to 17 questions/s (launch peak), held
3 minutes, then spiked to 34/s (2×) for 1.5 minutes.

| | p50 | p95 | max |
|---|---|---|---|
| Page (home, guides, embassies) | 239 ms | 386 ms | 1.37 s |
| `/api/search` | 215 ms | 339 ms | 4.71 s (cold start) |
| `/api/ask` time to first byte (mock) | 177 ms | 297 ms | 3.85 s |

16,101 requests, **0 failed (0.00%)**, all checks passed, at most 25 VUs in use. The real model adds 5–25 s of
streaming to written answers but no server CPU while it waits. Not tested: real Haiku latency and limits (paid), and
the Firewall challenge path. The run added about 6,900 searches and 2,200 asks to the shared daily counters for
2026-12-07.

Re-run: deploy a preview with the same `-e` overrides (`vercel deploy -e MOCK_LLM=1 -e ANTHROPIC_API_KEY=dummy …`).
Then run `BASE=… SITE_PASSWORD=… VERCEL_BYPASS=… ~/bin/k6 run ops/loadtest/k6-launch.js` on the server. `vercel curl`
adds a project "Protection Bypass for Automation" secret to make the preview reachable; revoke it afterwards with
`vercel project protection disable <project> --protection-bypass --protection-bypass-secret <secret>`.

## 5. Monitoring

- **Telegram (@katroibot), live since 2026-12-07.** `ops/monitor/health-watch.sh` runs every minute from the kotrai
  server's crontab (`~/ask-algeria-watch/`). It alerts on: site down or slow (over 4 s), free search failing, AI
  failing, answers paused (budget or kill switch), busy (rate limit), and store down. It also sends "recovered" and
  repeats open alerts every 30 minutes.
- For hourly counters on launch day, add this cron line on the server:
  `0 * * * * /home/kotrai/ask-algeria-watch/health-watch.sh --summary`.
- What to watch on `/api/health?days=1`: `ask_blocked_budget` rising (budget used up: raise
  `SURGE_DAILY_BUDGET_USD` and redeploy, or accept it), `ask_blocked_busy` and `ai_error_rate_limit` (tier
  limit: lower `SURGE_AI_MAX_PER_MIN`, or ask Anthropic for a higher tier), `ask_blocked_bot` high while
  `ask_answered` is low (BotID refusing real phones: `BOTID=off`, redeploy), `ask_cached` vs `ask_answered` (cache
  hit rate), and `store: down`.
- **Elsewhere:** Vercel → Observability (function errors, duration), Usage, Firewall (challenge rate); Upstash
  console (commands per day); Claude Console (spend, 429s).

## 6. Flip surge mode on / off

- **On:** Vercel → Settings → Environment Variables → Production: set `SURGE_MODE=1` (plus the budget you chose).
  Then Deployments → latest → Redeploy (env vars apply only to new deployments). With
  `ANSWER_CACHE_ACROSS_DEPLOYS=1` the redeploy keeps the warmed cache. Check `/api/health`, which should show
  `"surge": true`.
- **Correcting a wrong answer with the cache pinned:** changes to the official pages or consulate records start a
  fresh cache. A fix in a guide or in code does not: bump `PROMPT_VERSION` in `lib/prompts.ts` with it.
- **Off** (when traffic cools, after a few days): remove `SURGE_MODE` and redeploy. The normal limits and the $5
  budget come back.
- **Emergency stop for paid calls:** `AI_DISABLED=1` and redeploy. Everything free keeps working.

## 7. Cost at 100,000 visitors (day one, estimate)

| Item | Estimate |
|---|---|
| Claude, if every written-answer request were answered (160K, minus about 25% from cache, ≈ 120K × $0.001) | ≈ $120–160 |
| Claude, as capped: `$5` / surge `$25` / `$100` per day | **$5 / $25 / $100** (≈ 4.8K / 24K / 97K answers) |
| Claude, hard ceiling from `SURGE_AI_MAX_PER_MIN=200` | ≈ $12 an hour |
| Vercel Pro: about 1.1M invocations ($0.60/M), about 12 CPU-h ($0.128/h), memory GB-h for streaming answers ($0.0106/GB-h), about 4–5M CDN requests ($2/M), about 100 GB transfer ($0.15/GB beyond the included allowance) | ≈ $10–40 above the $20/month seat |
| Upstash pay-as-you-go, about 2M commands | ≈ $4 |
| **Day one total** | **≈ $40–150**, depending mainly on the Claude budget you choose |

After day one, traffic should drop. The surge budget is the ceiling every day surge stays on. The Anthropic monthly
cap and the Console spend limit sit above everything.
