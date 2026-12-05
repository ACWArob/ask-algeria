# Cost and spending protection

Prices checked 2026-11-03 on the Claude pricing page (per million tokens): Claude Haiku 5.5 $0.10 in / $0.50 out
(×5 above 100k prompt tokens), Claude Sonnet 5.5 $2 in / $10 out. Token counts below are estimates from our prompt
sizes (~3 characters per token, more for Arabic); the real numbers are in the `[ask]` / `[spend]` logs.

## What each action costs

| Action | Model calls | Estimated cost |
|---|---|---|
| Search, guides, embassies, Prepare my file | none | $0 (Vercel only) |
| Written answer, cache hit | none | $0 |
| Written answer | Haiku: ~7k tokens in (rules ~2.3k + 8 page excerpts ~3–5k), ~400–900 out; plus a ~0.5k-token query rewrite for ~30% of questions | ≈ $0.001 (max ≈ $0.0016) |
| Written answer, worst case (2 Haiku failures → Sonnet fallback) | Sonnet | ≈ $0.03 (rare) |
| Translate a photo / short text | Haiku: ~1.6k image tokens + up to 1.8k out | ≈ $0.001 |
| Translate a PDF (capped at 10 pages) | Haiku: ~1.5–3k tokens per page | ≈ $0.003–0.004 |

## Average visitor (assumptions: 2 searches, 40% ask for written answers, 1.5 answers each, 10% translate one document)

≈ $0.0007–0.001 in Claude per visitor → about **$1 per 1,000 visitors**, **~$100 per 100,000 visitors**.
Vercel: the free Hobby tier is for non-commercial use; a paid plan (about $20/month plus usage at the time of writing — check vercel.com/pricing) may cost more than the AI at this scale.

## Protection (lib/spend.ts)

| Layer | Setting | Default |
|---|---|---|
| Kill switch (AI off, free search keeps working) | `AI_DISABLED=1` | off |
| Daily budget (reserves room before each call; settles using reported token usage) | `AI_DAILY_BUDGET_USD` | 5 |
| Written answers per visitor per day | `AI_DAILY_PER_IP` | 40 |
| Document translations per visitor per day | `TRANSLATE_DAILY_PER_IP` | 10 |
| PDF pages per translation (PDFs whose pages can't be counted: max 1.5 MB) | `TRANSLATE_MAX_PDF_PAGES` | 10 |
| Requests per minute per visitor (existing) | `RATE_LIMIT_PER_MIN` | 20 |
| Upload size / question length / answer length (existing) | lib/config.ts | 4 MiB / 1,000 chars / 1,400 tokens |
| Site password (existing) | `SITE_PASSWORD` | on |

Request bodies cannot select a model, credential, output-token cap, or retry policy. The server uses Haiku 5.5 for
query expansion, Haiku 5.5 by default for answers and translations, and Sonnet 5.5 by default for the last answer
attempt. Deployment overrides can choose either of those priced models. The SDK's automatic retries are disabled.
Each attempt needs its own budget reservation, including expansion and fallback. Translations of files reserve using
the model's full context limit because the token count depends on how the provider decodes the file. If a call ends
without reporting usage, the full reservation counts toward that day's budget.

**Set the monthly ceiling in the Claude Console.** Use a dedicated workspace and workspace-scoped API key for
the website. Under Settings → Spend limits, select that workspace and set its monthly limit. Give the scheduled
accuracy cross-check a separate key so its usage does not draw from the website workspace. Keep the app budget
as an admission estimate and use the provider ceiling for billing.

## Shared store for hosted AI

Vercel, Netlify, and public deployments require a shared Redis store for paid calls. Connect Upstash Redis under
Vercel → Storage, and ensure the target environment has `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
The `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` pair also works. Redeploy after connecting the store.
Local private development can use memory. If a configured store fails, fresh AI calls pause until it recovers.
Free search and guides stay available, and cached answers can still be served from memory.

The daily settled spend key is `aa:spend:<day>`, and active reservations use `aa:held:<day>`. Redis atomically
checks both values before admitting each call. The app settles the reservation when usage arrives. Unconfirmed
settlements keep the reservation for that day. Daily keys expire after two days. The visitor quota key
`aa:quota:<kind>:<day>:<hashed IP>` also expires after two days. Cache entries `aa:ans:<hash>` expire after 24 hours.

Commands (each command in a pipeline counts): only `/api/ask` and `/api/translate` use the store.

| Request | Commands (HTTP requests) |
|---|---|
| Search, guides, embassies | 0 |
| Written answer, cache miss | ~7: cache GET 1 + guard 3 (GET total, INCR + EXPIRE quota) + spend 2 (reserve + settle) + cache SET 1; +2 when the query rewrite runs (~30%) → ~7.6 (5–7 requests) |
| Follow-up answer (not cached) | ~7: guard 3 + spend 2 per model call (rewrite + answer) |
| Written answer, cache hit | 0 (this instance's memory) or 1 (GET) |
| Already blocked visitor | 0 |
| Document translation | 5 (guard 3 + spend 2) |

With the visitor assumptions above (0.6 written answers and 0.1 translations per visitor), 10,000 visitors ≈ 6,000 × 7.6
+ 1,000 × 5 ≈ **50,000 commands**. Upstash's free tier should cover that; check the current limits on Upstash's pricing
page before relying on it.

## DeepSeek on OpenRouter: which steps (eval of 2026-12-05)

Measured on production builds (`tests/model-eval.test.ts`, run by `scripts/build-eval.mjs`; results were served at
`/api/health?eval=1`). Claude cost is list price × tokens; DeepSeek cost is what OpenRouter billed with
zero-data-retention routing.

| Step | Claude | DeepSeek | Quality | Decision |
|---|---|---|---|---|
| Query rewriting (`expand`) | Haiku $0.000147 | Flash $0.000031 | Relevant page in top 3: Flash 176/189, Haiku 173/189; language right 174 vs 176 | **Flash** |
| Short text translation (`translate`) | Haiku $0.000371 | Flash $0.000119 | Automatic checks 12/12 vs 9/12 (Haiku drifted to MSA for Darija); only 12 samples | Optional; more samples first |
| Written answer (`answer`) | Haiku $0.00086 | Flash $0.00038, Pro $0.0041 (1 sample) | Blind grading of 32: Claude correct 50/64, grounded 54, 0 misleading; Flash 45, 49, **2 misleading** | **Claude** |

Production answers already use Claude **Haiku** 5.5 ($0.10 / $0.50 per M), which is cheaper than DeepSeek V4 Pro on
OpenRouter's zero-retention providers. Sonnet ($2 / $10) is only the fallback.

Cost per 1,000 questions (every question rewritten and answered; cache hits make it lower):

| Setup | Per 1,000 | Questions per $1,000 |
|---|---|---|
| Claude only (Haiku), today | ≈ $1.01 | ≈ 990,000 |
| Flash rewriting + Claude answers (recommended) | ≈ $0.89 | ≈ 1.1 million |
| Flash rewriting + Flash answers (fails the quality bar) | ≈ $0.41 | ≈ 2.4 million |
| DeepSeek Pro answers | ≈ $4.13 | ≈ 240,000 |
| Claude Sonnet answers | ≈ $17 | ≈ 57,000 |

To switch on: Vercel → Production env `AI_PRIMARY_PROVIDER=openrouter`, `AI_PRIMARY_STEPS=expand`, with credit on the
OpenRouter account of `OPENROUTER_API_KEY`; redeploy. Off again: remove `AI_PRIMARY_STEPS` and redeploy.
