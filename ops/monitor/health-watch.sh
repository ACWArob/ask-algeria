#!/usr/bin/env bash
# Ask Algeria launch watchdog (LAUNCH-DAY.md, "Monitoring"). Runs every minute from cron on the kotrai server:
#   * * * * * /home/kotrai/ask-algeria-watch/health-watch.sh
#   0 * * * * /home/kotrai/ask-algeria-watch/health-watch.sh --summary      (launch day: hourly counters)
# Checks the public /api/health and sends Telegram alerts through kotrai's paired bot (@katroibot) when something
# changes: site down or slow, free search failing, AI failing, written answers paused (budget / switched off),
# "busy" (provider rate limit), shared store down. Sends "recovered" when it is fine again and repeats an open alert
# every 30 minutes. --summary sends today's counters, --test a test message. Never prints the bot token.
# Bot: TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in the environment, else kotrai's ~/.t3/service.env + paired chat file.
set -u
URL="${WATCH_URL:-https://www.algeriagov.online/api/health}"
STATE="${WATCH_STATE:-$HOME/.cache/ask-algeria-watch.state}"
SLOW_MS="${WATCH_SLOW_MS:-4000}"
REPEAT_S=1800
mkdir -p "$(dirname "$STATE")"

send() {
  # WATCH_DRY_RUN=1 (tests): print what would be sent, never contact Telegram.
  if [ "${WATCH_DRY_RUN:-}" = "1" ]; then echo "WOULD SEND: $1"; return 0; fi
  MSG="$1" python3 - <<'PY'
import hashlib, os, pathlib, urllib.parse, urllib.request, sys
token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
base = pathlib.Path.home() / ".t3"
if not token:
    try:
        for line in (base / "service.env").read_text().splitlines():
            if line.startswith("TELEGRAM_BOT_TOKEN="):
                token = line.split("=", 1)[1].strip().strip('"').strip("'")
    except OSError:
        pass
if token and not chat:
    f = base / "userdata" / ("telegram-%s.chat" % hashlib.sha256(token.encode()).hexdigest()[:24])
    try:
        chat = f.read_text().strip()
    except OSError:
        pass
if not token or not chat:
    print("no Telegram bot/chat found; message was: " + os.environ["MSG"], file=sys.stderr)
    sys.exit(1)
data = urllib.parse.urlencode({"chat_id": chat, "text": os.environ["MSG"], "disable_web_page_preview": "true"}).encode()
try:
    urllib.request.urlopen("https://api.telegram.org/bot%s/sendMessage" % token, data=data, timeout=15).read()
except Exception as e:
    print("Telegram send failed: %s" % type(e).__name__, file=sys.stderr)
    sys.exit(1)
PY
}

if [ "${1:-}" = "--test" ]; then send "Ask Algeria watchdog: test message. Watching $URL every minute."; exit $?; fi

summary=""; [ "${1:-}" = "--summary" ] && summary="?days=1"
start=$(python3 -c "import time;print(int(time.time()*1000))")
out="$(curl -s -m 20 -w '\n%{http_code}' "${URL}${summary}")"
code="${out##*$'\n'}"; body="${out%$'\n'*}"
ms=$(( $(python3 -c "import time;print(int(time.time()*1000))") - start ))

if [ -n "$summary" ]; then
  line="$(printf '%s' "$body" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    c = (d.get("metrics") or [{}])[0].get("counts", {})
    keys = ["search", "ask", "ask_answered", "ask_cached", "ask_blocked_budget", "ask_blocked_quota", "ask_blocked_busy",
            "ask_blocked_bot", "ask_failed", "ai_error_rate_limit", "ai_error_overloaded"]
    print(" | ".join("%s=%s" % (k, c.get(k, 0)) for k in keys) + " | surge=%s paused=%s" % (d.get("surge"), d["ai"].get("paused")))
except Exception as e:
    print("could not read metrics: %s" % e)
')"
  send "Ask Algeria today (UTC): $line"; exit 0
fi

problems="$(printf '%s' "$body" | CODE="$code" MS="$ms" SLOW="$SLOW_MS" python3 -c '
import json, os, sys
code, ms, out = os.environ["CODE"], int(os.environ["MS"]), []
try:
    d = json.load(sys.stdin)
except Exception:
    d = None
if code != "200" or d is None:
    out.append("site DOWN (HTTP %s)" % (code if code not in ("", "000") else "timeout"))
else:
    ai = d.get("ai") or {}
    if d.get("search") != "ok": out.append("free search failing")
    if ai.get("status") == "failing": out.append("AI failing (last error: %s)" % ai.get("lastError"))
    if ai.get("paused") == "provider_credit":
        out.append("AI credit used up: written answers paused, free search still works (check the Anthropic Console balance)")
    elif ai.get("paused"):
        out.append("written answers paused: %s" % ai["paused"])
    if ai.get("busy"): out.append("busy: provider rate limit, free answers only")
    if ai.get("degraded") == "rate_limit": out.append("AI provider is rate-limiting us: written answers erroring, free search still works")
    elif ai.get("degraded") == "timeout": out.append("AI provider is timing out: written answers erroring, free search still works")
    if d.get("store") == "down": out.append("shared store (Upstash) down or over its quota: written answers off, free search still works")
    if ms > int(os.environ["SLOW"]): out.append("slow: health took %d ms" % ms)
print("; ".join(out))
')"

now=$(date +%s)
prev="$(cat "$STATE" 2>/dev/null || true)"
prev_at="${prev%%|*}"; prev_problems="${prev#*|}"
[ "$prev_at" = "$prev" ] && { prev_at=0; prev_problems=""; }
if [ -n "$problems" ]; then
  if [ "$problems" != "$prev_problems" ] || [ $((now - prev_at)) -ge $REPEAT_S ]; then
    send "Ask Algeria ALERT: $problems ($URL)" && echo "$now|$problems" > "$STATE"
  fi
elif [ -n "$prev_problems" ]; then
  send "Ask Algeria recovered: all checks OK (${ms} ms)." && echo "$now|" > "$STATE"
fi
exit 0
