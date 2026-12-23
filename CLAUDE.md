# CLAUDE.md — Ask Algeria (software)

Independent Q&A site for Algerian government services (en / fr / ar Fusha / dz Darija). Answers only from official pages, with citations. Password-protected demo on Vercel (was Netlify).
Stack: Next.js 16 App Router (React 19, proxy.ts instead of middleware, async cookies/headers/params) + TypeScript + Tailwind, Anthropic SDK, MiniSearch, Vercel (Netlify config kept as fallback). Default branch: `main`.

## Commands
```bash
npm i
npm run dev                         # local; MOCK mode answers without Claude calls
npm test                            # vitest, all
npx vitest run tests/x.test.ts      # one file ← prefer this
npm run lint && npm run typecheck   # lint = eslint . (flat config eslint.config.mjs; `next lint` is gone in 16)
npm run build                       # prebuild rebuilds data/index.json
npm run refresh                     # check-updates → crossref → index (weekly GitHub Action does this)
node scripts/import-apify.mjs <dataset.json>   # add crawled pages to the corpus (Apify dataset id or local .json)
node scripts/crawl-local.mjs --dry-run          # crawler for running from INSIDE Algeria (no deps); see docs/algeria-developer-guide.md
```

## Layout
- `app/(site)/` — pages (home, ask, translate, services/[slug] guides, embassies, directory, about); `app/api/` — search (free, no AI), ask (Claude), translate, login, logout, feedback
- Free search quality: `lib/synonyms.ts` (en/fr/ar/Darija/Arabizi concepts) + coverage scoring in `lib/search.ts`; gate = `tests/search-eval.test.ts` over `qa/search-eval.json` (≥95% top-3). A missed real query → add it to the eval, then fix synonyms.
- Prepare my file: `/prepare` (components/PrepareClient.tsx, lib/prepare*.ts, lib/packet-html.ts, lib/zip.ts). Asks inside/outside Algeria first (each situation has a `place`); points naming other consulates go in a separate "specific consulates" box. Personal details never leave the browser: no fetch/log of those fields, ever. Letters are our own neutral template, never an imitation of an official form.
- Answer cache: `lib/answer-cache.ts` (first questions only, 24h; shared via Upstash when configured, else per instance; `ANSWER_CACHE=off` disables, `=memory` forces memory) and `lib/expand-local.ts` (skip the LLM query-rewrite when synonyms already cover the question). Watch `[ask]` log lines for hit rate.
- Spending guard: `lib/spend.ts` checks per-IP quotas and reserves the estimated cost of every paid call before it starts, including retries. Paid routes pause without a reachable shared store on Vercel, Netlify, or public deployments. Free search only flushes its usage counter after the response. Workspace billing ceiling: docs/cost.md.
- Public launch: `PUBLIC_SITE=1` (lib/site.ts) removes the password gate and allows indexing (robots via /api/robots, app/sitemap.ts, meta robots; the X-Robots-Tag header is decided at build time, so redeploy after changing it). Keep AUTH_SECRET or IP_HASH_SECRET set: it keys the IP hashes in Upstash.
- Safety: visitor text is `untag`ged before it goes in prompt tags (lib/prompts.ts); answers only link official hosts (lib/official-hosts.ts, regenerate when missions/sources change); quotas key IPv6 by /64 (lib/ratelimit.ts ipKey). Legal/privacy text: lib/i18n-legal.ts and the About privacy list must match what the code stores.
- Monitoring: `/api/health` (public, no password; Vercel firewall bypass rule so bot protection doesn't challenge it) runs a real search, reports AI status from lib/health.ts (last API error kind: credit/auth/overloaded) and, with `?days=N`, daily counts from lib/metrics.ts (buffered, flushed to Upstash at most every 10 s via next/server `after`, first count at once). `.github/workflows/uptime.yml` checks it every 10 min; failures email the owner. Never add visitor data or spend to it.
- Repo is public for show, all rights reserved (LICENSE). Never commit names of testers, private links (Google Sheets/Drive), emails or secrets.
- Contact us: About page form → `/api/feedback` with `kind: "contact"` (`[contact]` log lines, + FEEDBACK_WEBHOOK_URL); optional `CONTACT_EMAIL` shows a mailto.
- Extra pages: `/status` (lib/portal-status.ts, cached checks from our server + tester notes in sources.json), `/embassies/[id]` (lib/mission-page.ts), `/glossary` (lib/glossary.ts), exemption card (lib/exemption.ts, quotes official pages verbatim). Their strings live in lib/i18n-status.ts, lib/i18n-mission.ts, lib/i18n-extra.ts (key-parity tested).
- Quick answer (free, top of results): `lib/quick-answer.ts` (coverage gate: tests/guide-coverage.test.ts). The person's own office pages first (best lines, cited), else the matching guide's points for their office/location, else the best lines of the top pages.
- Voice questions: `lib/voice.ts` (browser Web Speech API: Chrome/Android → Google, Safari → Apple; we never get audio, the words fill the box and are sent like typed text; no button where unsupported). Permissions-Policy allows `microphone=(self)`. Strings `ask.voice*` in all 4 json; About privacy + /legal mention it.
- Location: `lib/where.ts` — picker options, validation, and the office for a saved place (sent as `where` to /api/search and /api/ask).
- Cost model: typed questions and suggested follow-ups start with free `/api/search` results. Claude (`/api/ask`) runs for "Get a written answer" or when continuing its own clarification chips.
- `lib/` — `posts.ts` (where the person lives → which consulate/APC), `clarify.ts` (ask-first chips), `prompts.ts`, `search.ts` + `search-core.mjs`, `missions.ts`, `detect.ts` (language/topic), `i18n/*.json` (4 languages, keep keys in sync)
- `data/` — `corpus.json` (pages), `sources.json` (sites), `missions.json` (embassies/consulates), `index.json` (generated)
- `scripts/` — crawl, import, refresh, crossref; `tests/` — vitest

## Conventions
- Match surrounding style; no new dependencies without asking.
- Every user-facing string goes in all 4 `lib/i18n/*.json`. Darija is Algerian, never Moroccan.
- Official sources only. Archived copies keep the original URL plus `archived_url` and `extraction: "archived"`.
- Location matching uses Unicode lookarounds, not `\b` (breaks on Arabic).
- `/api/ask` deadline: 25 s on Vercel (`VERCEL` env), 9 s on Netlify (10 s cap); override with ANSWER_DEADLINE_MS. Thinking stays disabled; keep answers fast anyway.

## Testing
- Behavior change ships with a test change. Bugs: failing test first.
- Answer quality: rerun the QA set (76 questions, all 4 languages) against the deploy after prompt/search changes.

## Done means
lint + typecheck + affected tests pass, build passes, and you've said how you verified.

## Git (only when I ask)
Conventional commits: `feat|fix|refactor|test|docs: what + why`. Never commit secrets (ANTHROPIC_API_KEY, SITE_PASSWORD, Apify token).

## Lessons

- 2026-12-23 — the private-site proxy redirected hidden admin pages before the admin gate could return 404 — handle hidden admin paths before the generic site login.

- 2026-12-13 — passport fees were stale in five places at once (saved pages, stored FAQ answers, guide rows, the search index and the answer-cache key): the guide was fixed and written answers still quoted old amounts — when an official amount or rule changes, refresh the saved page (`scripts/refresh-records.mjs`), rebuild the index (`npm run index`, which also changes the cache key), withdraw stale stored answers (`data/faq-withdrawn.json`), and add a test that no old amount is left (tests/stale-fees.test.ts).
- 2026-12-13 — a rate-limited or rejected provider call (HTTP 4xx) was charged as spend, so a burst of 429s emptied the day's budget with nothing spent — release the hold for any failure before output reached us (4xx, 5xx, dropped connection, timeout: `unbilledRejection`), keep it only once output started; the SDK retry stays off (`maxRetries: 0`) so a failure is one hold (tests/provider-failures.test.ts).
- 2026-12-13 — a record added to data/corpus.json with a URL another record already has is dropped by the index without a message — refresh an existing page by its id, and run the links test after adding records.
- 2026-12-13 — Playwright journeys looped on "Compiled in 0ms" after many edits: a stale `.next` cache made the dev server reload on every request — `rm -rf .next` before judging a browser failure.
- 2026-12-13 — price notices on official sites disagree (a fee page not updated after the consulate's own notice, Milan, Nantes, Montréal) — quote an amount only where the office's own page states it, say so where its pages differ, and date the check.

- 2026-12-13 — search normalization erased prepositions and could merge different answer intents — use spelling-only answer keys and preserve legacy dispute matching.

- 2026-12-13 — early form input could be lost on slow mobile connections — enable the client-only question field after hydration.

- 2026-12-13 — Playwright worker restarts exhausted the shared local sign-in limit — give browser journeys a localhost-only signed session fixture.

- 2026-12-13 — English background requests reset the French cookie after Next removed its prefetch headers — use browser Fetch Metadata before persisting a URL language and verify in a real browser.

- 2026-12-10 — widening the gate for missed questions let "my id on Discord" through, refused "a bakery to make bread" and sent "born in France, passport?" to birth registration — test the neighbouring question that must not change, not only the missed one.
- 2026-12-10 — adding "son was born" synonyms emptied "register birth of my newborn" search: a concept's terms all join the query — to steer a guide use `leadsIf`, and run the full suite after any synonym change.
- 2026-12-10 — a mission with no website (Casablanca) quoted London's rules again: the November fix covered a named country only — take the country from the office's mission record (lib/missions officeCountry).
- 2026-12-10 — one slow store call left budget holds counted all day, and a budget refusal looked healthy — settle with `{ critical: true, once: true }`; /api/health reads the refusal flag, not just spend.

- 2026-12-09 — a Marseille or Grenoble contact question showed the Paris embassy's address: French posts also list amb-algerie.fr, and the first mission in the file with any of their hosts won — match a post's domains in their own order, and test the card for every city, not only the offices that have their own host.

- 2026-12-09 — free quick answers quoted unrelated pages (CNAS allowances for "paypal", rural housing for an AADL file, visa extension for a tourist visa): a shared word in a page's text is not relevance, and a national page is not a resident's office — check every example question from Algeria and abroad (tests/quick-answer-accuracy.test.ts).

- 2026-12-09 — on Arabic pages every empty dir="auto" box was left-to-right, and the screen-reader "You:" inside a dir="auto" bubble decided the direction of the question — an empty auto box needs the :placeholder-shown rule in globals.css (give it placeholder=" "), and helper text inside a dir="auto" element gets its own dir; check with qa/rtl-check.mjs.
- 2026-12-09 — source cards ran off 360px phones: a `grid` with only `sm:grid-cols-2` has an auto-width column on phones, which `truncate` text stretches — give grids `grid-cols-1`, and run `node qa/mobile-a11y.e2e.mjs` after layout changes.

- 2026-12-09 — after a "Lyon" chip a nationality question was written from Lyon's passport pages, and a passport-fee answer had no fee page — a chip or short follow-up searches and filters on the question before it, and the written answer always gets the free quick answer's pages (tests/written-context.test.ts).

- 2026-12-09 — translations lost "[illegible]", "[removed]" and bracketed names because they went through the answer renderer's citation clean-up, and MOCK output has no such text — render visitor documents with `<Markdown document>`, and test /translate with realistic replies (qa/understand-doc.browser.mjs).
- 2026-12-09 — a phone in dark mode printed near-white text on white, and "New York" or "للجزائر" typed as the office claimed other consulates' rules — apply the dark theme to `screen` only, and drop generic words before matching an office name (qa/prepare-file.browser.mjs).

- 2026-12-09 — A destination ("passport to travel to France") replaced the saved place and asked an Oran resident for a French city — read residence from `residenceText(question)`, never the raw question.
- 2026-12-09 — a refused question was copied into the next search and blocked an in-scope request — omit refused searches from conversation context.
- 2026-12-09 — demande12s.interieur.gov.dz (abroad-only 12S portal) appeared in sources for DZ/Oran users; LLM recommended it despite WHERE instruction — mark abroad-only portals in sources.json and exclude them from in-Algeria source sets.

- 2026-12-09 — an Arabic recipe question passed as a short follow-up to a 12S search — test off-topic refusals with prior service context.

- 2026-12-08 — a domestic 12S search showed the ordinary online birth certificate steps without a 12S route — give the birth commune and identify the audience for the separate online 12S service.
- 2026-12-08 — report quotas and unconfirmed shared-store writes also returned a successful response — return an error when the report was rejected or its storage could not be confirmed.
- 2026-12-08 — a failed answer report displayed a thank-you and discarded the draft — acknowledge feedback after a successful response and preserve the draft on a rejected submission.
- 2026-12-06 — older passport fee tables predate amendments — check Article 136 and subsequent finance laws for domestic fees, and Article 136 bis for consular fees.
- 2026-12-06 — a registration page in another language hid the mission card even when the localized guide won — base contact fallback on the answer displayed.
- 2026-12-06 — readGeo trusted x-nf-geo / cf-ipcountry on Vercel, where clients can send them (same bug class as clientIp) — any request header read for location, IP or identity must be the current platform's own.
- 2026-12-06 — long travel and Darija questions returned empty search despite exact official pages — retry with service concepts when coverage rejects every candidate, preserving office and subject exclusions.
- 2026-12-06 — the search eval passed while Nantes visa and office-specific queries missed — test saved location, connection headers, guide selection and forbidden sources.
- 2026-12-06 — a fee from an uncited page passed the answer gate — check numbers, durations and subject against the citations attached to each sentence before caching.
- 2026-12-06 — Montreal consular registration surfaced a criminal-record line because it mentioned consular cards — require the subject in the fallback page title and show the verified office contact when guidance is missing.
- 2026-12-06 — 404 tabs said only "Ask Algeria": a `<title>` in the page body comes after the layout's metadata title, and the first one wins — set titles with `generateMetadata`, never a body `<title>`.
- 2026-12-06 — Haiku launch test: written answers randomly showed "switched off" (1 of 22) because the paid gate used the store's 300 ms warm timeout and its 15 s skip window — gate calls pass `{ critical: true }` (2 s, one retry, ignore the skip).
- 2026-12-06 — "best pizza in Lyon" got the consulate's passport lines: a question with no service word matched pages on the place name only — such questions need a page containing one of their own non-place words (`coversOwnWords`); an office-hours question answers with the office card only.
- 2026-12-06 — "I live in Marseille…" then a follow-up went back to the saved Montreal — a residence phrase in the chat (`detectPost(text, true)`) beats the saved place; a place only mentioned (nationality, trip) never does.
- 2026-12-06 — cleiss.fr was added to sources.json without lib/official-hosts.ts, tests/markdown-links.test.ts was red at HEAD for hours — run it after any sources/missions change.
- 2026-12-06 — AI_DAILY_PER_IP=40 stopped the tester after 40 asks (blocked ones count too) — plan a test session's volume per IP.
- 2026-12-06 — overnight user test: "how do I get a consular card" in Lyon got only the deregistration section (every other guide point named another country's consulate) — a section that answers one situation carries `onlyIf` (lib/quick-answer.ts); an emptied guide shows nothing rather than the wrong section.
- 2026-12-06 — "I live in France…" with no city got the in-Algeria passport steps, and a paused or failed written answer wiped the free results its notice pointed to — a known country abroad means abroad sections before the city is chosen; paused replies are marked (meta.paused / "\u0000PAUSED") and the turn keeps its results.
- 2026-12-06 — map audit: 80% term overlap served another question's answer for 50/63 near misses (mother→daughter, 7→17 years, expired→stolen, Mila→Milan) — knownAnswer needs the same term sequence and office city; matchFaq examples come only from the same office city or answers naming no office (tests/faq-nearmiss.test.ts).
- 2026-12-04 — live: a Lyon written answer began "Colorado is covered by the Consulate General of Algeria in San Francisco" — the model copied the prompt's example sentence. Prompt examples use the person's real office or neutral wording, never a sample place; PROMPT_VERSION is in the answer-cache key, bump it when the prompt changes.
- 2026-12-04 — launch check: the Claude key had expired on Nov 26 and nothing alerted — /api/health only saw errors from real AI calls, and a private site made none. Health now does a free, cached key check (models list); uptime.yml fails on it.
- 2026-12-03 — cached answers bypassed the new citation guard — verify source URLs on cache hits and rebuild rejected entries to preserve citation numbers.
- 2026-11-30 — typed follow-ups always used a paid answer — search official sources first and carry over the last service only for questions that refer back to it.
- 2026-11-30 — weekly refresh aborted when a response timed out after headers — handle body-read timeouts inside the per-source check so the rest of the refresh can continue.
- 2026-11-30 — local browser sign-in started on `127.0.0.1` and Next redirected to `localhost`, crossing the form's allowed origin — use `localhost` throughout local login/logout browser tests.
- 2026-11-30 — concurrent paid calls were admitted before completed usage reached Redis — reserve daily budget atomically before each provider call and keep the full hold when usage is missing.
- 2026-11-29 — attack sweep: a JSON body of `null` crashed /api/search and /api/ask (500 on `body.question`) — lib/body.ts readJson refuses anything but a JSON object (400).
- 2026-11-10 — sweep of 10 guides × 12 places: English "ID card" wasn't the cni topic (only "identity"), Algiers was quoted Oran's wilaya pages (the example wilaya portals in lib/posts ALGERIA counted as the person's office), and English readers got French office text — only the person's own wilaya portal (+ national pages) is their office, other wilaya portals are never quoted, and for en readers French office facts lose to a guide in English (office pages stay as links). In ar/dz, "الخدمة الوطنية" wasn't detected (pattern lacked the article) and London consular registration had no answer — guideAnswer now passes over emptied sections to any section for the right side (in Algeria/abroad), guide points that mix a national rule with a consulate's note are split so the national part reaches everyone, and the office's own facts are the last resort before nothing. Gate: tests/guide-coverage.test.ts (10 topics × 12 places × en/ar/dz, in the reader's language).
- 2026-11-10 — Lyon/Marseille/Montreal passport answers were raw French page text even for en/dz readers: every abroad point in the passport guide cited US/UK/Italy consulates, so all were (rightly) skipped for other countries and the guide came back empty — the guide now has the Ministry's checklist for everyone abroad (section abroad-documents), and guideAnswer moves past emptied sections to the next one that matches. Homepage examples come from tests/home.test.ts-checked lists; the page/site count is data/corpus-stats.json (written by build-index).
- 2026-11-09 — podcast check: a Marseille passport question got the Bordeaux consulate's notice ("invites residents of its district") as the quick answer — once the person's office abroad is known, the best-lines fallback never quotes another consulate's page (national pages only; other consulates stay as links).
- 2026-11-05 — security pass 2: hidden Unicode tag characters could ride along with a normal question (the cache key drops them, the model reads them), so one visitor could cache a poisoned answer for everyone; zero-width spaces could also split an ID past redaction — lib/redact.ts stripInvisible runs first on all visitor text. Login form and translate uploads are size-capped too.
- 2026-11-05 — security pass: API routes accepted a 5 MB JSON body, and answer links like `//evil.example` skipped the official-site check (not `http`) — every route reads its body with lib/body.ts readJson and a size cap (413 above it); in answers only official http(s) sites, our own `/paths`, `#` and mailto:/tel: become links.
<!-- date — what broke — the rule. Newest at top. Prune past ~25 lines. -->
- 2026-12-04 — every page shipped all four language files to the browser, and searching shifted the layout and scrolled the question away — client components import values from lib/i18n/core.ts (tested), and layout state that a scroll depends on updates in useLayoutEffect. Search details: docs/seo.md.
- 2026-11-05 — UI pass: one import in lib/posts.ts (used by the browser) pulled all of missions.json into the embassies page bundle (+160 KB) — keep browser-side modules free of data imports (tested); Arabic fonts are not preloaded and limited to Arabic letters (en/fr pages −200 KB); French-only consulate hours get an English translation too.
- 2026-11-05 — metrics showed 0 searches/answers for a week: counts flushed only from a fire-and-forget call a minute after a server started, so short-lived Vercel servers lost them — flush with `after()` (the platform waits for it), first count at once, then every 10 s. The /api/health limit is 120/min so monitors sharing a connection aren't refused.
- 2026-11-05 — QA: a cut-off query-expansion reply (bad JSON) marked the AI "failing" in /api/health — only failed API calls count as AI errors; parse the partial reply (lib/llm parseExpansion), max_tokens 700.
- 2026-11-05 — QA: a stolen-SIM question was answered "for Boulder, Colorado" with SF pages — the connection's location is used only for office-dependent topics (lib/posts locationDependent); "وانا في دزاير" now counts as in Algeria, and the longer of two overlapping place matches wins (الجزائر العاصمة).
- 2026-11-04 — Ethiopia's quick answer quoted London/Milan/New York rules: its embassy has no website, so no other mission was excluded — exclude other countries' missions by country even when the person's own has no hosts (lib/missions otherMissionHosts, used by free search and /api/ask); "immatriculation" also pulled vehicle pages into consular registration. Written answers use the same coversTopic filter as free search.
- 2026-11-04 — npm audit: Next 14 and 15 had unfixed advisories (only 16.4.5 was clean) — upgraded to Next 16 + React 19.2.9; check `npm audit --omit=dev` is 0 before each deploy (dev-only tools may still show findings).
- 2026-11-04 — first shared-store call on a cold Vercel instance timed out at 300 ms, so the answer cache write was skipped — give the first call 1.5 s (connection setup), then the short limit.
- 2026-11-04 — pre-launch audit: privacy text no longer matched what feedback/cache/IP counting store — any change to what is logged or stored updates About privacy + /legal in all 4 languages.
- 2026-11-04 — tester living in Algeria saw London/Washington rules in her passport checklist — ask inside/outside Algeria before showing any procedure, and keep one consulate's rule out of everyone's list.
- 2026-11-03 — free results showed only links and the user said it didn't help — always lead with the facts themselves (quick answer), links second.
- 2026-11-03 — clientIp trusted `x-nf-client-connection-ip` first, which a client can send on Vercel → unlimited per-IP quota — read only the header the current platform sets.
- 2026-10-31 — "unemployment benefit" found nothing (pages are French), "hajj registration" returned consular registration — cross-language synonyms + rare-word-weighted coverage; measure every search change on the eval (baseline was 86% top-3).
- 2026-10-31 — guessing location from words/connection gave mixed offices — ask "in Algeria (wilaya) / outside (country → consulate)" first (lib/where.ts, saved in the browser); a place or country named in the question still wins.
- 2026-10-31 — every question cost 2 Claude calls even when a guide or official page already answered it — first question = free search results; AI only on request or follow-up. Measure with the `[search]` vs `/api/ask` log lines.
- 2026-10-30 — 15 of our site links were wrong (old/renamed ministry domains) — the tester in Algeria is the check; take her corrected links, keep archived pages under their original URL.
- 2026-10-28 — Lyon passport answer cited Médéa wilaya pages — someone living abroad gets no wilaya-portal sources (category "wilayas" in sources.json).
- 2026-10-28 — guide pages were prebuilt (generateStaticParams) and would ignore the language cookie — pages that read cookies must be `dynamic = "force-dynamic"`.
- 2026-10-28 — follow-up detection matched "son" inside "person" — keyword regexes use Unicode word lookarounds, always.
- 2026-10-28 — user said "France" but got an answer for the connection's city (Ohio) — a named country disables geo; ask which city.
- 2026-10-28 — "hours of the consulate in Beijing" answered for the user's connection city (Ohio) — a mission named in a contact question beats geo; only for contact questions, or "France" would skip the city question.
- 2026-10-28 — "register my marriage in Algeria" (said from abroad) was read as living in Algeria — plain "in Algeria/في الجزائر" is not a residence; only "I live in / ساكن في / j'habite en" counts.
- 2026-10-28 — moved Netlify → Vercel — geo comes from x-vercel-ip-country/-region/-city; data/*.json must stay in outputFileTracingIncludes.
- 2026-10-28 — "register at the consulate" / "apostille" weren't detected as topics in any language, so the bot never asked where you live — test every LOCATION_FIRST topic in en/fr/ar/dz.
- 2026-10-28 — short Arabic follow-ups ("باريس") got English/French answers copied from French sources — check the script of the first ~120 chars and retry once with a language instruction.
- 2026-10-28 — follow-up answers contradicted earlier ones (photo count, phone, office) — send the start of the previous answer with each question and tell the model to stay consistent.
- 2026-10-28 — "in Toronto… go to Montreal?" picked Montreal (longest name won) — pick the place the person lives in ("live in/moved to/ساكن في"), else the first mentioned.
- 2026-10-28 — France/UK/Canada offices pointed at invented `cg<city>.mfa.gov.dz` domains, so boosting did nothing and the bot invented URLs — take every office domain from data/missions.json, never guess a pattern.
- 2026-10-28 — Lyon users got US rules (USPS, 2x2 photos) — exclude other countries' mission domains from search once the country is known.
- 2026-10-28 — "where do you live?" repeated 3× when the user didn't answer — ask once per conversation, then answer generally.
- 2026-10-28 — answer said "the excerpts don't list" — the `<official_excerpts>` tag primed the word; name prompt tags in words the model may repeat to users.
- 2026-10-28 — mfa.gov.dz mission sites time out from outside Algeria — use Wayback `web/2026id_/<url>` via Apify; fill empty fields only, source = archive URL.
- 2026-10-28 — tester headers pasted as one string landed in a single cell — check pasted ranges cell by cell after writing to a Sheet.
- 2026-10-27 — mixed London/NY/DC answer when location was unknown — location-dependent topics ask "where do you live?" first (chips), no LLM call.
- 2026-10-27 — "I think you mean Denver" hedging — state the detected office as fact; banned hedge phrases per language.
- 2026-10-27 — Arabic place names never matched — `\b` is ASCII-only; use `(?<![\p{L}\p{N}])…(?![\p{L}\p{N}])` with `iu`.
- 2026-10-27 — NY/SF consulates missing from answers — boost the person's own office domains in search; check main diaspora posts first.
- 2026-10-26 — "Something went wrong" on Netlify — extended thinking + long answers blew the 10 s limit; keep thinking off, cap tokens.
- 2026-10-26 — streams dropped in Chrome at ~4.5 s — don't tie the stream to `req.signal`; client retries once buffered.
- 2026-10-26 — said an `sk-ant-usr` key wouldn't work; it did — test before claiming a credential is invalid.
- 2026-12-06 — a chatbot with a broad prompt answers anything (code, recipes, jailbreaks) and every such question costs a paid call — the scope gate lives in code before any model call (lib/topic-gate.ts); tune its word lists against the real question sets in tests/topic-gate.test.ts so real questions are never refused.
- 2026-12-06 — `git add tests` swept in another session's untracked test file — stage files by name, and check `git status` for files you didn't write before committing.
- 2026-12-06 — the print card printed 4–7 pages (card + blank pages) and long unbroken words/the details table were cut at the page edge — hide other content with `display:none` (never `visibility:hidden`), give print tables `table-layout:fixed` + `overflow-wrap`, and run the print-test Playwright matrix (~/code/claude-projects/algeria-web/print-test/scripts) after any print-CSS change.
- 2026-12-07 — the answer cache key includes the deploy SHA, so every redeploy empties a warmed cache, and `vercel curl` silently adds a project-wide Protection Bypass secret — warm the cache after the last deploy (or set ANSWER_CACHE_ACROSS_DEPLOYS=1), and revoke any bypass secret a load test created.
- 2026-12-09 — `git stash pop` in one worktree restored another agent's stash (the stash list is shared by all worktrees) — never use `git stash` while several worktrees are active; commit to your branch instead.

- 2026-12-13 — pages that printed a date failed to hydrate (#418) because the server's and each browser's ICU data spell month names differently — write month names in `lib/dates.ts`, never `Intl` month/weekday names in anything rendered on the server.
- 2026-12-13 — the topic gate refuses a real procedure question when its Arabic/Darija word is not on the allow list, and the refusal hid the written-answer button — add the term to `STRONG_ARABIC`/`STRONG_LATIN` with a case in tests/gate-false-refusals-r2.test.ts, and keep the button for "no-service" refusals.
