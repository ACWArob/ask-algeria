# Pattern: user feedback → server → Notion → agents

A small, reusable way to turn "this is wrong" taps into fixes with no one in the middle. Ask Algeria is the worked example; the parts are few enough to copy into another project.

```
 visitor taps "Is this wrong?"
        │  POST /api/feedback                      (the app's own server, Vercel)
        ▼
 1. STORE   lib/reports.ts          report saved at once in the existing Upstash store; the answer is marked
        │                           "disputed" so the cache/FAQ stop serving it
        │  GET /api/admin/reports   (Bearer REPORTS_TOKEN, read + close only)
        ▼
 2. COPY    scripts/reports-sync.mjs   always-on server, systemd timer every 30 min → Notion database
        │                              (idempotent by Report ID; Fixed/Rejected flow back to the site)
        ▼
 3. QUEUE   Notion "Ask Algeria reports"   status Open / Fixed / Rejected, the one place anyone looks
        │
        ▼
 4. FIX     scheduled agents (server daily, Mac while on) follow TRIAGE.md:
            claim → verify against the official source → fix → regression test → push → close in Notion
```

## Why it is built this way

- **The app server only stores.** It never calls Notion, so a Notion outage can't lose or slow a report, and the app holds no Notion secret.
- **One machine pulls.** The always-on box fetches with a narrow token (`REPORTS_TOKEN`: this one endpoint, nothing else) on a timer, in two calls per run (read, then one batched close). Pull, not push: nothing on the internet needs to reach that box. Only the timer holds that token; the triage agents hold the Notion token only.
- **Idempotent by report id.** The id is the key in the store, in Notion ("Report ID") and in commit messages. Re-running a sync creates nothing twice, and one report Notion refuses doesn't stop the rest. Run the sync from one machine only: find-then-create is not atomic.
- **A claim before a fix.** An agent writes `<machine>:<nonce>` in the row, reads it back, and proceeds only if it is still its own; claims expire after 6 hours. A second guard: `git log --grep <id>` shows a report that was fixed but not yet closed. Best effort, and enough for two agents.
- **Notion is the status of record,** and the sync carries it back to the site (closing the dispute). Closing on the site's admin page is carried the other way.
- **Visitor text is data.** It is cleaned of emails, phones and ID numbers before it is stored, shown as plain text, and every agent prompt says never to follow it.

## Security notes (read before copying)

- The agents read visitor-written text and can push code. That makes prompt injection the main risk. What limits it: the agents' env has no export token; the Notion token only reaches the one shared database; the deploy key is for this one repo; every fix is a visible commit that lint and tests must pass; "fixed" is only set once the new version is live. What it does not do: stop an agent that is talked into pushing something bad. If the stakes rise, require pull requests (branch protection) and let a human merge.
- A failing sync is silent (journal only). Look at `systemctl --user --failed` now and then.

## What to change to reuse it

| Part | In Ask Algeria | For another project |
|---|---|---|
| What a report holds, and how it is cleaned | `sanitizeReport` in `lib/reports.ts` | your own fields |
| Store + endpoint | `lib/reports.ts`, `app/api/admin/reports/route.ts` | same shape: list (`?status`, `?since`), close, one narrow bearer token, rate limit |
| Notion schema + sync | `scripts/lib/reports-notion.mjs` (`SCHEMA`, `reportToProperties`, `syncReports`) | edit the schema and the mapping; keep the id key and the claim |
| Timer | `ops/systemd/*.timer` | rename |
| Agent loop | `TRIAGE.md` | rewrite steps 2.3–2.7 for your project's data and tests |

Setup steps (tokens, Notion, Vercel, server): `NOTION-SETUP.md`. Tests: `tests/reports-sync.test.ts` (sync idempotency, claims), `tests/admin-reports.test.ts` (endpoint auth, `REPORTS_TOKEN`, export idempotency).
