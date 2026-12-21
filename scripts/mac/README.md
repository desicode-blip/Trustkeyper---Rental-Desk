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

## Background lead importer (no AI, no Chrome) — `inbox-importer/`
A small Node program run by launchd (`com.trustkeyper.rentaldesk-importer`) at login and every 10 minutes.
It reads GPT's `gpt-*.json` files in `~/RentalDesk-Inbox` (outside ~/Documents, so launchd may read it),
applies the same rules as the desk page (phone needed, Hyderabad only, freshness, duplicate check),
writes new leads to Firestore, moves finished files to `done/` (files that fail stay for a retry),
and reports to `config/macImporter`. While it reports, the desk page's own Chrome importer stands aside
and the red "Leads are not flowing in" bar stops asking for folder access. Log: `~/Library/Logs/rentaldesk-importer.log`.

Sign-in: the TrustKeyper Google org blocks service-account keys, so the importer uses a one-time Google sign-in
as info@trustkeyper.com: `gcloud auth application-default login` (Aman signs in in the browser), then
`gcloud auth application-default set-quota-project trustkeyper-rental-desk`. If that sign-in ever lapses, the importer
stops reporting, the red bar says so, and the desk page's own Chrome import takes over again.
(A key file at `~/Library/Application Support/TrustKeyper/rentaldesk-importer-key.json`, chmod 600, is used instead if one exists. Never commit it.)

Install:
```
D="$HOME/Library/Application Support/TrustKeyper/inbox-importer"; mkdir -p "$D"
cp scripts/mac/inbox-importer/importer.mjs scripts/mac/inbox-importer/package.json "$D/"
(cd "$D" && npm install --omit=dev)
sed -e "s#__HOME__#$HOME#g" -e "s#__NODE__#$(which node)#g" scripts/mac/inbox-importer/com.trustkeyper.rentaldesk-importer.plist > ~/Library/LaunchAgents/com.trustkeyper.rentaldesk-importer.plist
plutil -lint ~/Library/LaunchAgents/com.trustkeyper.rentaldesk-importer.plist
launchctl bootout gui/$(id -u)/com.trustkeyper.rentaldesk-importer 2>/dev/null
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.trustkeyper.rentaldesk-importer.plist
launchctl kickstart -k gui/$(id -u)/com.trustkeyper.rentaldesk-importer
```
Stop: `launchctl bootout gui/$(id -u)/com.trustkeyper.rentaldesk-importer`.
