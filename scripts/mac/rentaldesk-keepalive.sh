#!/bin/bash
# Rental Desk keep-alive v2 (runs from launchd at login, every 10 minutes, and right after the Mac wakes).
# Keeps the whole lead cycle running while the laptop is on: ChatGPT/Codex (WhatsApp scraping),
# Chrome + one Rental Desk tab (Facebook collector + imports into the live desk).
# New in v2: notices when GPT's lead files are waiting but not being imported, and tells Aman with a Mac notification.
URL="https://rentaldesk.trustkeyper.com/#discovery"
INBOX="${RD_INBOX:-$HOME/Documents/RentalDesk-Inbox}"
STATE="$HOME/Library/Application Support/TrustKeyper"
LOG="$HOME/Library/Logs/rentaldesk-keepalive.log"
CODEX_APP="${CODEX_APP:-ChatGPT}"
mkdir -p "$STATE"
log(){ echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
notify(){ osascript -e "display notification \"$1\" with title \"Rental Desk\" sound name \"Glass\"" >/dev/null 2>&1; }

# 1. GPT/Codex (WhatsApp scraping)
if ! pgrep -f "/${CODEX_APP}.app/Contents/MacOS/" >/dev/null 2>&1; then
  open -g -a "$CODEX_APP" && log "started $CODEX_APP"
fi

# 2. Chrome + exactly one desk tab (Facebook collection and all imports run in this tab)
if ! pgrep -x "Google Chrome" >/dev/null 2>&1; then
  open -g -a "Google Chrome" && log "started Chrome"; sleep 10
fi
n=$(osascript <<'AS' 2>>"$LOG"
tell application "Google Chrome"
  set n to 0
  repeat with w in windows
    repeat with t in tabs of w
      if (URL of t) contains "rentaldesk.trustkeyper.com" then set n to n + 1
    end repeat
  end repeat
  return n
end tell
AS
)
if [ "${n:-0}" = "0" ]; then
  open -g -a "Google Chrome" "$URL" && log "opened desk tab"
fi

# 3. Health check: GPT files older than 30 minutes still in the inbox = the desk is not importing them
#    (folder access lapsed, tab asleep, or signed out). The desk imports every 10 minutes when healthy.
if [ -d "$INBOX" ]; then
  waiting=$(find "$INBOX" -maxdepth 1 -name 'gpt-*.json' -mmin +30 2>/dev/null | wc -l | tr -d ' ')
  newest_done=$(ls -t "$INBOX/done"/gpt-*.result.json 2>/dev/null | head -1)
  echo "$(date '+%Y-%m-%d %H:%M:%S') waiting=$waiting last_import=${newest_done:+$(date -r "$newest_done" '+%Y-%m-%d %H:%M')}" > "$STATE/rentaldesk-health.txt"
  if [ "${waiting:-0}" -gt 0 ]; then
    stamp="$STATE/.last-alert"
    # alert at most once every 2 hours
    if [ ! -f "$stamp" ] || [ $(( $(date +%s) - $(stat -f %m "$stamp") )) -ge 7200 ]; then
      notify "$waiting lead file(s) are waiting to be imported. Open the Rental Desk tab and click Allow access again on the red bar."
      touch "$stamp"; log "ALERT: $waiting inbox file(s) not imported"
      open -a "Google Chrome" "$URL"
    fi
  fi
else
  log "inbox folder missing: $INBOX"
fi
