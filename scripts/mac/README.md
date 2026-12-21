# Rental Desk on Aman's Mac: full cycle whenever the laptop is on

Cycle: ChatGPT/Codex scrapes the two WhatsApp groups into `~/Documents/RentalDesk-Inbox/gpt-*.json` ->
the open Rental Desk tab imports them into the live desk every 10 minutes. The Chrome extension collects
Facebook from the same tab (auto-run timer now starts when the desk loads) and the tab copies those leads in every 30 minutes.

`rentaldesk-keepalive.sh` (launchd, at login + every 10 min + on wake) keeps ChatGPT, Chrome and one desk tab
open, and now raises a Mac notification when GPT files sit in the inbox for more than 30 minutes without
being imported. Status line: `~/Library/Application Support/TrustKeyper/rentaldesk-health.txt`.

Install / update (replaces v1 in place):
```
D="$HOME/Library/Application Support/TrustKeyper"; mkdir -p "$D"
cp scripts/mac/rentaldesk-keepalive.sh "$D/" && chmod +x "$D/rentaldesk-keepalive.sh"
sed "s#__HOME__#$HOME#g" scripts/mac/com.trustkeyper.rentaldesk-keepalive.plist > ~/Library/LaunchAgents/com.trustkeyper.rentaldesk-keepalive.plist
plutil -lint ~/Library/LaunchAgents/com.trustkeyper.rentaldesk-keepalive.plist
launchctl bootout gui/$(id -u)/com.trustkeyper.rentaldesk-keepalive 2>/dev/null
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.trustkeyper.rentaldesk-keepalive.plist
launchctl kickstart -k gui/$(id -u)/com.trustkeyper.rentaldesk-keepalive
```

One-time steps only Aman can do (Chrome and macOS only accept them from him):
1. In the desk tab: Facebook leads > Setup > ChatGPT lead inbox > Allow access again > **Allow on every visit**
   (this is the permission that lapsed on 11 Dec; "every visit" keeps it across reloads and restarts).
2. chrome://settings/performance > Always keep these sites active > add `rentaldesk.trustkeyper.com`.
3. Allow notifications from Script Editor / osascript the first time macOS asks.
Limits: nothing runs while the lid is closed or the Mac sleeps; it catches up within about 10 minutes of waking.
