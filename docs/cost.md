# Cost and spending protection

Estimate of 2026-12-07 for www.algeriagov.online (production commit `ea1fcba`). Replaces the estimate in `65a03d3`
($0.80–1.11 per 1,000 paid answers). That one guessed tokens from character counts; billed usage is higher.

## Summary

| | Typical | Heavy (p90 tokens) |
|---|---|---|
| Claude, per 1,000 written answers (not from cache) | **$1.00–1.03** | $1.34 |
| Claude, per 1,000 user questions (32% end in a paid answer) | **$0.32–0.33** | $0.43 |
| Claude, per 1,000 user questions if every one is written | $1.00–1.03 | $1.34 |
| Paid answers that fit in the $5 daily budget | about 4,800–5,000 | about 3,700 |

The 32% comes from our own test traffic, not real visitors. At the default budget the app admits at most **$5 of
Claude calls per UTC day** ($150 per 30 days), with or without a per-visitor limit. The deployed budget setting was not
checked; the Claude Console spend limit is the billing ceiling.

## Prices (official pages, checked 2026-12-07)

Claude, per million tokens ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)):

| Model | Input | 5-minute cache write | Cached input (read) | Output |
|---|---|---|---|---|
| Haiku 5.5 (production: rewrite, answers, translations), prompts up to 100k tokens | $0.10 | $0.125 | $0.01 | $0.50 |
| Haiku 5.5, prompts over 100k | $0.50 | $0.625 | $0.05 | $2.50 |
| Sonnet 5.5 (fallback only) | $2 | $2.50 | $0.10 | $10 |

The site does not use prompt caching (no `cache_control`), so every input token is billed at the full input price.

- Vercel ([pricing](https://vercel.com/pricing), [Hobby](https://vercel.com/docs/plans/hobby),
  [Pro](https://vercel.com/docs/plans/pro-plan), [functions](https://vercel.com/docs/functions/usage-and-pricing),
  [Flat Rate CDN](https://vercel.com/docs/pricing/flat-rate-cdn)): Hobby is $0 for
  [personal or non-commercial use](https://vercel.com/legal/terms) and includes 1M function invocations, 4 CPU-hours,
  360 GB-hours of memory, 1M CDN requests and 100 GB transfer a month. Pro is $20 a month with $20 usage credit; its
  included CDN capacity is 1M requests and 1 TB, and the next tier (10M requests) is $20 a month. In `iad1`, where
  our functions run: $0.128 per CPU-hour, $0.0106 per GB-hour, $0.60 per million invocations.
- Upstash Redis ([pricing](https://upstash.com/pricing/redis)): free up to 500K commands, 250 MB and 10 GB a month;
  pay as you go $0.20 per 100K commands, $0.25 per GB stored, bandwidth free up to 200 GB.

## Tokens per written answer

| Per paid answer | Input mean / p90 | Output mean / p90 | Cost, mean |
|---|---|---|---|
| Billed usage, 48 test questions (en, fr, ar, Darija), 2026-12-05, commit `8fd4794` | 6,016 / 8,457 | 508 / 665 | $0.00086 |
| Same questions at `ea1fcba` (prompt size +2%, estimated) | about 6,000 | about 508 | $0.00086 |
| 269 public forum questions at `ea1fcba` (estimated) | about 6,300 / 7,800 | about 508 | $0.00089 |
| Query rewrite, 189 billed calls on 2026-12-05 (added to nearly every answer) | | | $0.00015 |

- Input includes the system prompt (about 8,000 characters, roughly 3,300–4,000 tokens) and the official page excerpts.
- The `ea1fcba` rows come from prompts built offline with the model client replaced by a stub (no calls). Characters
  were converted to tokens with a fit on the 44 test questions still in scope (about 2.4 characters per token, 1.6 for
  Arabic script; 15% mean error on a single prompt). Output was not re-measured.
- This includes the page imports and scope changes since 2026-12-05. The rewrite ran for 267 of 269 forum questions.
- The heavy case uses billed p90 input and output (8,457 / 665) plus the p90 rewrite ($0.000164).

Rarer, costlier paths (frequency not measured): a wrong-language retry adds a second Haiku call; the Sonnet fallback
after two failed Haiku attempts costs about $0.017 per answer. If 1% of answers used it, add $0.17 per 1,000.

## Free and paid questions

A typed question first gets free search. Claude runs only for "Get a written answer" or a clarification chip. The
scope gate refuses off-topic questions before any model call, and cached answers are free.

Production counters from `/api/health?days=31` on 2026-12-07 (almost all our own testing, so **not a forecast**):

| Counter | Count |
|---|---|
| Free searches (`search`) | 182 |
| Written-answer requests (`ask`, 90, plus refused off-topic, 18) | 108 |
| · written by Claude, or failed after trying (paid) | 59 |
| · refused as off-topic (free) | 18 |
| · paused: AI off or store problem (free) | 18 |
| · from the 24-hour cache (free) | 8 |
| · stopped by a per-visitor limit (free) | 2 |
| · other, no model call, such as "where do you live?" (free) | 3 |

- **Share of questions that were paid:** 59 per 182 searches, 32% (68% stayed free). Used as the planning share. If the
  18 paused requests would have been paid, it is 42%, and the planning Claude costs rise by about 30%.
- **Cache hit rate:** 8 of the 67 requests that were cached or reached the model (12%). By test day: 29% on 5 December, 0% on the
  next counted day. Per-1,000-answer costs above assume 0%; at 12%, 1,000 answers shown cost about $0.88.
- **Why hits stay low:** only first questions are cached, for 24 hours, on near-identical text, language and office.
  A new deploy or index changes the key. A reported ("disputed") answer is neither served from cache nor stored, so
  each repeat is paid until the report is closed. The 280 forum questions had no exact duplicates.
- **Scope gate on stored questions (offline):** refused 11 of 280 forum questions and 4 of 48 test questions. These
  were not all reviewed as correct refusals; for example, a 2026 car tax sticker question was refused.
- Admin tester requests are counted in `ask` and again in `ask_admin` (none in this window). They skip the per-visitor
  limit, not the budget.
- Reports ("Is this wrong?") make no model calls.
- The common-questions map (`FAQ_EXAMPLES=1`) is assumed off, and no DeepSeek step ran according to the counters.

## Monthly cost

| Questions a month | Claude, planning (32% paid) | Claude, every question written (typical / heavy) | Upstash | Vercel | Total, planning |
|---|---|---|---|---|---|
| 1,000 | $0.33 | $1.03 / $1.34 | $0 | $0 Hobby, or $20 Pro | **$0.33** Hobby, $20 Pro |
| 10,000 | $3.30 | $10 / $13 | $0 | $0 Hobby, or $20 Pro | **$3.30** Hobby, $23 Pro |
| 100,000 | $33 | $103 / $134 | about $1.40 (up to $3.60) | $20–40 Pro | **$55–75** |

Translations are extra: about $0.37–0.38 per 1,000 short texts (12 billed samples, two runs). A 10-page PDF is at most about $0.0063
(modelled, not measured), so $6.30 per 1,000.

The weekly accuracy cross-check (GitHub Action, only if it has a key) is outside the app's budget: at most about $0.11
a run, $0.50 a month (modelled from its caps).

Assumptions behind the hosting columns (**not measured on Vercel**):

- Functions at 100,000 questions: about 300K invocations, 3 CPU-hours (free search used 23 ms of CPU locally; 100 ms
  per question assumed) and 85 GB-hours (2 GB instances, no sharing). All inside Hobby's allowances.
- CDN requests per question were not measured. More than 10 per question at 100,000 questions passes 1M, which pauses
  Hobby and moves Pro to the $20 CDN tier. Hence $20–40.
- Upstash: up to 16 commands per paid answer and 2 per search, about 0.7M a month at 100,000 questions (1.8M if all
  are written). This is over the free 500K.

## Per-visitor limits and abuse

Written answers are limited to **15 per IP per UTC hour and 60 per day** (`AI_HOURLY_PER_IP`, `AI_DAILY_PER_IP`;
0 = off). A value set in the Vercel environment overrides the default; it was not checked.

The counts are in the shared store, so every server instance sees the same one. The key is a keyed hash of the address
the hosting platform reports (IPv6 by /64). Only requests admitted for a new written answer count: off-topic refusals,
clarifying questions, cached and "answered before" answers, and refused requests do not. A visitor over a limit is told
when it resets, and free search keeps working. The admin cookie skips these limits only.

**Launch day:** `SURGE_MODE=1` raises the per-IP limits for shared carrier addresses and adds per-session limits, a
per-minute cap and a higher daily budget (LAUNCH-DAY.md, lib/surge.ts).

**Trade-off (CGNAT).** Algerian mobile carriers put many subscribers behind one IP address, so these limits are shared
by everyone behind it and real people can hit them. Raise the values (or set 0) if that happens.

Per answer, abuse is modelled at $0.0010 (typical) to $0.0021 (long follow-ups with the answer at the 1,400-token cap).

| With 15/hour and 60/day | Claude per day |
|---|---|
| 1 IP (15 an hour: $0.015–0.03; reaches 60 in 4 hours) | $0.06–0.13 |
| 10 IPs | $0.60–1.30 |
| 50 IPs | $3.00 to the $5 cap |
| 84 or more IPs (40 with the longest answers) | **$5 cap** |

| Both limits off (`0`) | |
|---|---|
| One source | can use up the day's $5 within hours |
| Worst case | **$5 per UTC day, $150 per 30 days** ($10 in 24 hours that span midnight UTC) |

- The limits slow one source; they do not lower the total ceiling. Many IPs can still use up the day, and written
  answers then pause for everyone until midnight UTC. Free search keeps working.
- The 20-a-minute limit is counted per server instance, so several instances allow more.
- Translations share the same $5, with 10 per IP per day: at most about $0.06 per IP.
- The $5 cap does not cover hosting: unwanted traffic to free routes still counts against the Vercel allowances.

## Bot protection

On Vercel, `/api/ask` checks [Vercel BotID](https://vercel.com/docs/botid) at the Basic level (free) before the answer
cache, the saved answers and any model call. Automated clients, and checks that fail, get the free search only and are
not counted against the per-IP limits. It needs no dashboard setting. Basic stops requests that lack the browser's
proof; it is not a determined-attacker defence (automation driving a real Chrome passed on 2026-12-07), so the limits
and the daily budget still apply. `/api/translate` is not covered.

- Do not enable Deep Analysis without deciding to pay for it ($1 per 1,000 checks on Pro).
- Scripts testing written answers on the live site are refused. To turn the check off, set `BOTID=off` and redeploy.
- A rise in `ask_blocked_bot` on `/api/health?days=7` with few answers means real browsers are being refused.

## Protection (lib/spend.ts)

| Layer | Setting | Default |
|---|---|---|
| Kill switch (AI off, free search keeps working) | `AI_DISABLED=1` | off |
| Bot check on written answers (Vercel only) | `BOTID=off` turns it off | on |
| Daily budget (reserves room before each call; settles using reported token usage) | `AI_DAILY_BUDGET_USD` | 5 (above 20 needs `AI_BUDGET_OVERRIDE=1`) |
| Written answers per IP per UTC hour | `AI_HOURLY_PER_IP` | 15 (0 = off) |
| Written answers per IP per UTC day | `AI_DAILY_PER_IP` | 60 (0 = off) |
| Document translations per visitor per day | `TRANSLATE_DAILY_PER_IP` | 10 |
| PDF pages per translation (PDFs whose pages can't be counted: max 1.5 MB) | `TRANSLATE_MAX_PDF_PAGES` | 10 |
| Requests per minute per visitor | `RATE_LIMIT_PER_MIN` | 20 |
| Upload size / question length / answer length | lib/config.ts | 4 MiB / 1,000 chars / 1,400 tokens |
| Scope gate before any model call | lib/topic-gate.ts | on |

Request bodies cannot select a model, credential, output-token cap, or retry policy. The server uses Haiku 5.5 for
query expansion, Haiku 5.5 by default for answers and translations, and Sonnet 5.5 by default for the last answer
attempt. The SDK's automatic retries are disabled. Each attempt needs its own budget reservation, including expansion
and fallback. Translations of files reserve by pages or image size. If a call ends without reporting usage, the full
reservation counts toward that day's budget.

**Set the monthly ceiling in the Claude Console.** Use a dedicated workspace and workspace-scoped API key for
the website. Under Settings → Spend limits, select that workspace and set its monthly limit. Give the scheduled
accuracy cross-check a separate key so its usage does not draw from the website workspace. Keep the app budget
as an admission estimate and use the provider ceiling for billing. The Console's usage page also shows real token
totals; compare them with this estimate once there is real traffic.

## Shared store for hosted AI

Vercel, Netlify, and public deployments require a shared Redis store for paid calls. Connect Upstash Redis under
Vercel → Storage, and ensure the target environment has `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
The `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` pair also works. Redeploy after connecting the store.
Local private development can use memory. If a configured store fails, fresh AI calls pause until it recovers.
Free search and guides stay available, and cached answers can still be served from memory.

The daily settled spend key is `aa:spend:<day>`, and active reservations use `aa:held:<day>`. Redis atomically
checks both values before admitting each call. Unconfirmed settlements keep the reservation for that day. Daily keys
expire after two days, as does the visitor quota key `aa:quota:<kind>:<day or hour>:<hashed IP>`. Cache entries
`aa:ans:<hash>` expire after 24 hours.

| Request | Commands (each command in a pipeline counted) |
|---|---|
| Free search | 0, plus metrics |
| Written answer, cache miss, limit off | 8: reported-answer list 1 (read at most every 30 s per instance) + cache GET 1 + guard 1 + spend 2 per model call × 2 + cache SET 1 |
| Same with the per-IP limits (default) | 9, counting the quota script as one command |
| Follow-up answer (not cached) | 2 fewer than a cache miss (no cache GET or SET) |
| Cache hit | 0–2 |
| Document translation | 7 (guard 2 + concurrency slot 3 + spend 2) |
| Daily metrics (`lib/metrics.ts`) | 0–4 per request: INCRBY + EXPIRE per counter, at most one flush per 10 s per instance |

## DeepSeek on OpenRouter (eval of 2026-12-05, off by default)

| Step | Claude | DeepSeek | Quality | Decision then |
|---|---|---|---|---|
| Query rewriting (`expand`) | Haiku $0.000147 | Flash $0.000031 | Relevant page in top 3: Flash 176/189, Haiku 173/189 | Flash |
| Short text translation (`translate`) | Haiku $0.000371 | Flash $0.000119 | Automatic checks 12/12 vs 9/12 (Haiku drifted to MSA for Darija); 12 samples | Optional |
| Written answer (`answer`) | Haiku $0.00086 | Flash $0.00038, Pro $0.0041 (1 sample) | Blind grading of 32: Claude 0 misleading, Flash 2 | Claude |

Using Flash for rewriting would save about $0.12 per 1,000 written answers. To switch on: Vercel → Production env
`AI_PRIMARY_PROVIDER=openrouter`, `AI_PRIMARY_STEPS=expand`, with credit on the OpenRouter account of
`OPENROUTER_API_KEY`; redeploy. Off again: remove `AI_PRIMARY_STEPS` and redeploy. DeepSeek prices were not re-checked
for this estimate.
