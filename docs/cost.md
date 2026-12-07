# Cost and spending protection

Prices checked 2026-11-03 on the Claude pricing page (per million tokens): Claude Haiku 5.5 $0.10 in / $0.50 out
(×5 above 100k prompt tokens), Claude Sonnet 5.5 $2 in / $10 out. Token counts below were measured on 2026-12-06
from captured prompts (see "Estimate of 2026-12-06" below), counted as characters ÷ 3.5 (Arabic script ÷ 2.2) with
no tokenizer; the high case uses ÷ 3. The real numbers are in the `[ask]` / `[spend]` logs.

## What each action costs

| Action | Model calls | Estimated cost |
|---|---|---|
| Search, guides, embassies, Prepare my file | none | $0 (Vercel only) |
| Written answer, cache hit | none | $0 |
| Written answer | Haiku: ~4.2k tokens in (rules ~2.2k + about 4 page excerpts; p90 5.4k), ~450 out (p90 ~580); plus a Haiku query rewrite ($0.000147 measured) for ~all questions longer than 6 words | ≈ $0.0008 (high ≈ $0.0011) |
| Written answer, common-questions map on (`FAQ_EXAMPLES=1`) | Haiku: ~6.9k tokens in (p90 8.8k; +3 checked answers and their pages), ~450 out; plus the rewrite | ≈ $0.0011 (high ≈ $0.0015) |
| Written answer, "answered before" hit (map on) | none | $0 |
| Written answer, worst case (2 Haiku failures → Sonnet fallback) | Sonnet | ≈ $0.03 (rare) |
| Translate a photo / short text | Haiku: ~1.6k image tokens + up to 1.8k out | ≈ $0.001 |
| Translate a PDF (capped at 10 pages) | Haiku: ~1.5–3k tokens per page | ≈ $0.003–0.004 |

## Average visitor (assumptions: 2 searches, 40% ask for written answers, 1.5 answers each, 10% translate one document)

That is 0.6 written-answer requests and 0.1 translations per visitor, and 0.3 written-answer requests per typed
question. Today (map off): ≈ $0.0005–0.0011 in Claude per visitor → **≈ $53–107 per 100,000 visitors** (answers
$43–67, translations $10–40). Map on: ≈ $67–131. See the table below for all three setups.
Vercel: the free Hobby tier is for non-commercial use; a paid plan (about $20/month plus usage at the time of writing — check vercel.com/pricing) may cost more than the AI at this scale.

## Protection (lib/spend.ts)

| Layer | Setting | Default |
|---|---|---|
| Kill switch (AI off, free search keeps working) | `AI_DISABLED=1` | off |
| Daily budget (reserves room before each call; settles using reported token usage) | `AI_DAILY_BUDGET_USD` | 5 |
| Written answers per visitor per day | `AI_DAILY_PER_IP` | off (unset or 0; set e.g. 40 to turn it on) |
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
| Written answer, cache miss | 9: cache GET 1 + guard 3 (GET total, INCR + EXPIRE quota) + spend 2 (reserve EVAL + settle EVAL) per model call × 2 (rewrite + answer) + cache SET 1. The rewrite runs for ~all questions (see below). Flash rewriting also reserves and settles (same 9; +2 if it falls back to Haiku) |
| Follow-up answer (not cached) | 7: guard 3 + spend 2 per model call (rewrite + answer) |
| Written answer, cache hit or "answered before" hit | 0 (this instance's memory) or 1 (GET) |
| Already blocked visitor | 0 |
| Document translation | 8 (guard 3 + concurrency slot 3 + spend 2) |
| Daily metrics (`lib/metrics.ts`, also on search) | 0–4: INCRBY + EXPIRE per metric, at most one flush per 10 s per instance; at low traffic each request flushes |

With the visitor assumptions above, 100,000 visitors ≈ 60,000 answer requests (10% cache hits at 1) × ~8.2 + 10,000 translations × 8,
metrics left out (busy instances batch them) → **≈ 0.57 million commands**; worst case (every search and answer flushes metrics:
+2 per search, +4 per answer, +2 per translation) **≈ 1.3 million**. At Upstash pay-as-you-go ($0.20 per 100,000
commands) that is ≈ $1.1–2.6 per 100,000 visitors, or $0 while inside the free tier; check the current limits on
Upstash's pricing page before relying on it.

## Estimate of 2026-12-06: three setups

Method (no paid calls). Input tokens: system + user prompt of each captured prompt
(`faq-run/capture/variants.json.gz` 718 and `web.json.gz` 280 plain prompts; `map.json.gz` 193 prompts with the map on,
`FAQ_MODE=map`, holdout questions), characters ÷ 3.5 (Arabic script ÷ 2.2). Output tokens: the 999 checked answers
written for the same prompts (`faq-run/gold`, `gold-web`), same rule; none reached the 1,400-token cap (DeepSeek Flash's
193 answers were shorter: mean 287). Rewrite costs: what the 2026-12-05 eval billed (Haiku $0.000147, Flash $0.000031
per call). Low case: mean tokens, 10% of answer requests free from the 24-hour cache, map on also 1% "answered before".
High case: p90 tokens at characters ÷ 3, no free hits. The 2026-12-05 eval's measured Haiku answer cost ($0.00086)
falls inside this range.

| Measured | Plain (map off) | Map on |
|---|---|---|
| Input tokens, mean / median / p90 | 4,249 / 4,217 / 5,356 (n = 998) | 6,925 / 6,906 / 8,833 (n = 193; same questions plain: 3,915 mean) |
| of which the rules (system prompt) | ~2,200 | ~2,200 |
| Page excerpts, mean (max) | 4 (8) | 6 (12) |
| Output tokens, mean / p90 | 452 / 578 | not measured separately; assumed the same |
| Query rewrite needed (`lib/expand-local.ts` over the 280 forum questions) | 279 / 280 (99.6%; 264 are longer than 6 words) | same |

Repeat rates in the 280 forum questions (proxy for the cache and "answered before"): 0 exact duplicates after
normalising, 0 pairs at ≥ 0.8 shared terms in the same language, 3 (1%) at ≥ 0.5. Read by hand, about 40 (~14%) ask
the same thing as an earlier question (documents to open a bank account, formalities to marry in Algeria, residence,
AADL 3 registration), but always in different words, often in another language. Both free paths need near-identical
text (the cache key is the normalized question; "answered before" needs the same word sequence and office), so
~14% is a ceiling no safe matcher reaches. `knownAnswer` against the 997-entry map (each question's own entry
excluded): 0 / 280 hits. So the forum supports 0% free hits (high case). The low case's 10% cache hits are an
assumption for identical first questions (the home page examples and the "Ask about this" buttons send fixed words);
"answered before" is set to 1%, since the cache already catches same-day repeats and visitors rarely type a stored
forum question word for word.

| Setup | Per 1,000 paid answers (cache misses) | Per 1,000 answer requests | Per 1,000 typed questions | Per 100,000 visitors (Claude + DeepSeek) |
|---|---|---|---|---|
| A. Today: Haiku rewrite + Haiku answer, map off | $0.80–1.11 | $0.72–1.11 | $0.22–0.33 | $53–107 |
| B. Map on | $1.06–1.51 | $0.95–1.51 | $0.28–0.45 | $67–131 |
| C. Map on + DeepSeek Flash rewrite | $0.95–1.40 | $0.84–1.40 | $0.25–0.42 | $61–124 |

Per 100,000 visitors includes translations ($10–40). Add Upstash ($0–2.6, above) and Vercel (Hobby $0 for
non-commercial use; Pro about $20/month plus usage — check vercel.com/pricing). Not included: the rare Sonnet fallback
(≈ $0.03 per answer when two Haiku attempts fail) and the Flash rewrite's fallback to Haiku when its reply is unusable.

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

Cost per 1,000 questions as measured by that eval (every question rewritten and answered; cache hits make it lower;
the 2026-12-06 estimate above, from more prompts, gives $0.80–1.11 for "Claude only" and $0.95–1.40 with the map on):

| Setup | Per 1,000 | Questions per $1,000 |
|---|---|---|
| Claude only (Haiku), today | ≈ $1.01 | ≈ 990,000 |
| Flash rewriting + Claude answers (recommended) | ≈ $0.89 | ≈ 1.1 million |
| Flash rewriting + Flash answers (fails the quality bar) | ≈ $0.41 | ≈ 2.4 million |
| DeepSeek Pro answers | ≈ $4.13 | ≈ 240,000 |
| Claude Sonnet answers | ≈ $17 | ≈ 57,000 |

To switch on: Vercel → Production env `AI_PRIMARY_PROVIDER=openrouter`, `AI_PRIMARY_STEPS=expand`, with credit on the
OpenRouter account of `OPENROUTER_API_KEY`; redeploy. Off again: remove `AI_PRIMARY_STEPS` and redeploy.
