# Monitoring

`/api/health` is public and free to call. It answers 200 when free search works (503 when it doesn't) and reports:

- `ai.status`: `ok`, `idle` or `failing`. It shows `failing` for 15 minutes after any "no credit" or "bad key" error, even if
  a later call worked, and for 30 minutes after other API errors with no success since.
- `ai.access`: the API key is accepted (free token-count check, every 10 minutes per server).
- `ai.authErrors`: credit/key errors in the last hour and 24 hours. Balance errors are recorded when a written answer or translation fails.
- `store`: the shared Redis store (budget, quotas, cache).

## Telegram watchdog (live)

`ops/monitor/health-watch.sh` runs every minute on the kotrai server and alerts Adam on Telegram (@katroibot) when
`/api/health` changes: down, slow, search or AI failing, answers paused or busy, store down. Details: LAUNCH-DAY.md §5.

## External monitor (recommended: GitHub's 10-minute cron really runs only a few times a day)

Free option: UptimeRobot (5-minute checks, email alerts). Adam's steps, about 3 minutes:

1. Sign up at https://uptimerobot.com (free plan) with the email that should get alerts.
2. **Add New Monitor** → type **Keyword**.
3. URL: `https://www.algeriagov.online/api/health`, interval **5 minutes**.
4. Keyword: `"failing"`, alert when the keyword **exists**. (A down site or a 503 also alerts.)
5. Alert contact: your email. Save.
6. Optional second monitor, type **HTTP(s)**, same URL: alerts on any non-200.

The GitHub workflow `.github/workflows/uptime.yml` stays as a backup.
