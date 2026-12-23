# Admin exports

Set a random `ADMIN_TOKEN` of at least 16 characters on the intended deployment and redeploy. Go directly to `/admin/sign-in` and submit the token. On private deployments, sign into the site at `/login` first. The admin session lasts seven days. Rotating or removing the token invalidates that session.

The dashboard downloads one UTF-8 CSV per table. To read directly from the shared store with Node 24, use the existing Upstash or Vercel KV connection credentials in your local environment.

```sh
node scripts/export-admin.mjs ./out/admin-export
```

Choose a new output directory. The CSVs contain the last 31 UTC days of stored metrics and the shared index's retained thumbs-down reports. Thumbs-up votes contribute to daily totals. The shared store has no individual thumbs-up rows, star ratings, or search question or topic rankings. The top-questions CSV records that the rankings are unavailable. A report's question is included only when it exactly matches a reviewed public question in the same language. Other question text, report comments, answers, links, location, contact fields and IP data are omitted.

The warm-up list uses reviewed QA questions, including separate passport questions for Alger and Lyon. The metrics contain no query-level popularity data. Run the plan with `node scripts/warm-cache.mjs --verbose`. It performs no requests. After the intended deployment, pass its HTTPS origin with `--base` and add `--yes` to submit the requests. The displayed cost is an estimate based on Haiku usage and cache misses.
