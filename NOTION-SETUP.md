# Setting up the reports pipeline (you do this once; no one else handles the tokens)

Nothing here is to be pasted into a chat or a commit. Tokens go only into Vercel's settings and the untracked env files named below.

## 1. Notion

1. Notion → Settings → Connections → **Develop or manage integrations** → **New integration**. Name it `Ask Algeria reports`, type *Internal*, capabilities: **Read content, Update content, Insert content** (no user information). Copy the *Internal Integration Secret*.
2. Make or pick a Notion page to hold the database (for example "Ask Algeria"). On that page: **···** → **Connections** → add `Ask Algeria reports`.
3. In a terminal on your Mac, in the repo (the token stays in memory, not in shell history):
   ```
   read -s NOTION_TOKEN && export NOTION_TOKEN
   node scripts/notion-setup.mjs "<the page's URL>"
   unset NOTION_TOKEN
   ```
   It creates the database **Ask Algeria reports** and prints `NOTION_REPORTS_DB=<id>`. The id is not a secret.

## 2. Vercel

1. Make the export token yourself: `openssl rand -hex 32` (keep it for step 3; don't paste it anywhere else).
2. Vercel → the project → Settings → Environment Variables → add `REPORTS_TOKEN` = that value (Production), then redeploy.
3. Vercel → the project → **Firewall** → Custom Rule: *Request Path* **equals** `/api/admin/reports` → action **Bypass**. Without it Vercel's bot challenge answers the server with HTTP 429. The endpoint stays safe: it needs the token and is rate limited.

## 3. The kotrai server (Linux)

```
ssh -i ~/.ssh/lightsail-us-west-2.pem kotrai@100.83.179.124
```
1. Two env files, readable only by you (type the values in the editor yourself). The sync timer gets the export token; the triage agents don't, because they read visitor-written text:
   ```
   mkdir -p ~/.config/ask-algeria && chmod 700 ~/.config/ask-algeria
   install -m 600 /dev/null ~/.config/ask-algeria/sync.env
   install -m 600 /dev/null ~/.config/ask-algeria/agent.env
   nano ~/.config/ask-algeria/sync.env
   nano ~/.config/ask-algeria/agent.env
   ```
   `sync.env`:
   ```
   REPORTS_TOKEN=<the token from Vercel step 2>
   NOTION_TOKEN=<the integration secret>
   NOTION_REPORTS_DB=<the id from Notion step 3>
   ```
   `agent.env` (no REPORTS_TOKEN):
   ```
   NOTION_TOKEN=<the integration secret>
   NOTION_REPORTS_DB=<the id from Notion step 3>
   ```
2. The code, with a deploy key so the triage agent can push (GitHub → the repo → Settings → Deploy keys → add the public key, **allow write access**):
   ```
   ssh-keygen -t ed25519 -f ~/.ssh/ask-algeria-deploy -N "" -C "kotrai ask-algeria"
   cat ~/.ssh/ask-algeria-deploy.pub        # add this on GitHub
   printf 'Host github-ask-algeria\n  HostName github.com\n  User git\n  IdentityFile ~/.ssh/ask-algeria-deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
   git clone git@github-ask-algeria:ACWArob/ask-algeria.git ~/ask-algeria
   cd ~/ask-algeria && git config user.name ACWArob && git config user.email "<the email your Mac commits use>"
   ```
3. The timer (every 30 minutes; the server already has lingering enabled, so it runs while you're logged out):
   ```
   mkdir -p ~/.config/systemd/user
   cp ~/ask-algeria/ops/systemd/ask-algeria-reports-sync.* ~/.config/systemd/user/
   systemctl --user daemon-reload
   systemctl --user enable --now ask-algeria-reports-sync.timer
   systemctl --user start ask-algeria-reports-sync.service      # run once now
   journalctl --user -u ask-algeria-reports-sync.service -n 5 --no-pager
   ```
   A good run prints `[reports-sync] … created N, closed on server 0, closed in Notion 0`.

## 4. Your Mac (so its kotrai can work the same queue)

`~/.config/ask-algeria/agent.env` with only `NOTION_TOKEN` and `NOTION_REPORTS_DB` (mode 600). The Mac never needs `REPORTS_TOKEN`: only the server's timer copies reports (run the sync from one machine only). Then create the kotrai task from TRIAGE.md (below).

## 5. Check it end to end

On the site, ask a question, tap **Is this wrong?**, send a report. Within 30 minutes (or run the service by hand) a row appears in Notion with status Open. In `/admin` the same report is listed too.

## 6. The triage tasks

Create two scheduled kotrai tasks with the same prompt, *"Follow TRIAGE.md in the ask-algeria repo."*: on the server once a day (`--as server`), and on the Mac every hour while it is on (`--as mac`). The claim step in TRIAGE.md keeps them from fixing the same report.

If the sync stops working (an expired Notion token, say) nothing alerts you; it shows as a stale Notion list or in `systemctl --user --failed` and `journalctl --user -u ask-algeria-reports-sync.service` on the server.

If a token leaks: make a new one, replace it in Vercel / the env file, redeploy. `REPORTS_TOKEN` only reaches `/api/admin/reports`; revoke the Notion token in Notion → Integrations.
