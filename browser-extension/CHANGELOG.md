# Changelog

Baseline: Ajay's handoff build of the *Rental Desk Browser Collector* (`TrustKeyper-Collector-Handoff-2026-11-28`), which only allowed the collector's staging site (`trustkeyper-rental-staging.web.app`).

## 0.5.2 — 29 Dec 2026

**Knows which WhatsApp number it is reading (Aman, 29 Dec).**
- Reads the number WhatsApp Web is linked to from WhatsApp Web's own storage (`last-wid-md`); nothing is opened or changed.
- New action `whatsappWho` (open tab? how many tabs? linked number) for the desk's Setup check.
- `whatsappRead` takes an optional `phone`: if WhatsApp Web is linked to a different number, it reads nothing and returns `wrongNumber`.

## 0.5.1 — 29 Dec 2026

**WhatsApp Web layout changes (tested on Aman's Mac, all 4 groups read).**
- Header title is the header's first `span[dir=auto]` (its `span[title]` is now the member list).
- Opening a chat needs pointer events at the row's centre (pointerdown/mousedown/pointerup/mouseup/click).
- Chat-list search is a plain `input[type=text]` in `#side` (was contenteditable); the value is set through the native setter. Never the message box in `#main`.
- With several WhatsApp Web tabs, the one showing `#pane-side` is used.
- Desk: "flatmate/roommate needed" posts are room offers (owner), not tenants; a run counts as cut off only after 90 min (a full run takes about an hour).

## 0.5.0 — 29 Dec 2026

**Reads the named WhatsApp groups on WhatsApp Web (replaces GPT's WhatsApp reading).**
- GPT kept opening private chats, and ChatGPT's safety check blocked it on 28 Dec. Aman chose code instead (29 Dec).
- `whatsapp.js` (`rentalDeskWhatsApp`): opens a chat only from a chat-list title that exactly matches a requested group, checks the open chat's header title, and closes any other chat at once without reading. Read only: never types in the message box or sends. Reads `data-pre-plain-text` messages newer than `since`, scrolling up to 30 times.
- `background.js`: action `whatsappRead` reuses the open WhatsApp Web tab (or opens one in the background). New host permission `https://web.whatsapp.com/*`.
- Desk: runs it after each Facebook auto-run (9 AM + evening), parses owner/tenant posts with a phone (regex, no AI), imports with the inbox rules, bumps reposts, and shows status in Setup > WhatsApp groups.

## 0.4.9 — 23 Dec 2026

**Quiet mode during the desk's twice-daily auto-run.**
- Chrome crashed 72 times since November; 61 crash reports name the Careerflow extension (its job-site tracker trips a Chrome safety check and Chrome aborts, closing the desk tab mid-run).
- New action `quiet` (permissions `management`, `alarms`): `on` switches off enabled extensions matching Careerflow and remembers them; `off` switches back on only those. Safety: an alarm restores them after 45 min, and so does a Chrome restart.
- Desk (`discovery.js`): auto-run is now twice a day, 9:00 AM and an evening hour (default 6 PM, Setup), wraps each run in quiet on/off, and catches up as soon as Chrome is back.

## 0.4.8 — 4 Dec 2026

**A stuck operation no longer blocks every later run.**
- On 4 Dec a browser operation hung (a Facebook tab that never finished), so `busy` stayed true and the 11:17 auto-run got "did not respond" / "A browser operation is already running".
- `background.js`: `busyAt` is stamped when an operation starts; if `busy`/`groupBusy` has been set for more than 8 minutes, the next request clears it and runs.
- Desk (`discovery.js`): a failed auto-run is retried after 30 minutes instead of waiting the full 3 hours.

## 0.4.7 — 2 Dec 2026

**No more "Extension context invalidated" after an update.**
- The errors came from desk tabs opened *before* the extension was reloaded: those tabs keep running the old `bridge.js`, which throws when it tries to reach the reloaded extension (versions before 0.4.4 throw; 0.4.4+ only answer "updated").
- `background.js` `onInstalled`: after every install/update, the new `bridge.js` is injected into desk tabs that are already open.
- `bridge.js`: remembers its own version so a stale copy stays silent when a newer one runs in the same context.
- Desk (`discovery.js`): when a newer bridge announces itself, or an old one reports `EXTENSION_RELOADED`, the desk refreshes itself once it is idle (never mid-collection).
- Tested: Setup → *Apply extension update* moved 0.4.6 → 0.4.7 with both desk tabs reconnecting on their own.

## 0.4.6 — 2 Dec 2026

**Fresh posts only (7 days).**
- `extract.js`: when a post has no machine-readable `<time datetime>`, the post time is read from Facebook's short labels ("5h", "2d", "3w", "Yesterday at…", "28 November", "Nov 20") and stored as `listedAt`.
- `background.js`: each batch drops posts whose `listedAt` is older than `maxAgeDays` (default 7, sent by the desk, 1–60). Posts with no readable date are kept and checked again by the desk. Batches report `staleSkipped`.
- `bridge.js` forwards `maxAgeDays`. `ping` reports `fresh_days`. Version 0.4.6.

## 0.4.5 — 2 Dec 2026

**Per-search keywords for lead collection** (desk *Searches* tab).
- `background.js` `collect`: if the desk sends `keywords` (≤10, 3–80 chars), each one is added as an extra public Facebook post search (`public_post_search`, `publicOnly`) for a new session. Saved sessions keep their original routes.
- `ping` reports the `post_keywords` feature. Version 0.4.5.

## 0.4.4 — 30 Nov 2026

**bridge.js**
- Fixes *"Uncaught Error: Extension context invalidated"* (`bridge.js:8`). It happened when the extension was reloaded while a desk tab was open: the old content script kept running but had lost its link to the extension. The bridge now checks `chrome.runtime?.id` and wraps `sendMessage` in `try/catch`; instead of throwing it answers the page with `EXTENSION_RELOADED: …`. The desk shows "The Chrome extension was updated — Refresh".
- Accepts the new `reloadAgent` action and passes `keywords` through.

**background.js**
- New `reloadAgent` action: replies, then calls `chrome.runtime.reload()`. Lets the desk install an updated copy from disk without opening `chrome://extensions`.

**manifest.json / config.js** — version 0.4.4.

## 0.4.3 — 30 Nov 2026

**Keyword group discovery** (used by the desk's *Find and join groups* wizard).
- `bridge.js` forwards `keywords` (array of strings).
- `plan.js`: `create(area, keywords)` — when keywords are given, one Facebook group search route is built per keyword (max 10, 3–80 chars each) instead of the two fixed area searches. `matches(name, area, keywords)` — with keywords, any group whose name looks like housing (rent, flat, flatmate, room, PG, BHK, apartment, to-let, owner, broker, property…) is kept; the admin reviews the list before joining.
- `background.js` `discoverAllGroups`: passes keywords to the plan, stores them on the saved discovery state, and discards a saved state whose keywords differ (so a new search never resumes an old one).
- `ping` reports the `group_keywords` feature.

## 0.4.2 — 29 Nov 2026

- `config.js` `deskOrigins` and `manifest.json` `host_permissions` / `content_scripts.matches` now include the production desk: `https://rentaldesk.trustkeyper.com/*` and `https://trustkeyper-rental-desk.web.app/*` (staging collector origin kept).
- Version 0.4.2.

## Unchanged from the handoff

`extract.js`, `groups.js`, `queue.js`, the collection queue (`collect` / `continue` / `ack` / `pause` / `cancel`), saved-scan segments (9 min / 1,000 posts), membership reading and the 3-groups-per-batch limit for `inspectGroups` / `joinGroups`.

## Known issues (not fixed in the extension yet)

- `joinGroups` sometimes reports `access_blocked` although Facebook accepted the click (the membership header changes after the read). On 30 Nov the joins were done by clicking *Join group* in the same Chrome instead. Fix candidate: re-read membership after a longer wait before classifying.
- `inspectGroups` returns `unavailable` when Facebook is slow to render (≈5 of 110 groups on 30 Nov). Retrying later usually works.
