# Architecture — Rental Desk × Collector × Chrome extension × Claude

Four parts work together. Each has one job.

| Part | Where it runs | Job |
|---|---|---|
| **Rental Desk** (the platform) | `rentaldesk.trustkeyper.com` — Firebase Hosting + Firestore, project `trustkeyper-rental-desk`. Repo `desicode-blip/Trustkeyper---Rental-Desk` | Where the team works: Tenants, Properties, Brokers, Matches, calls. Also hosts the **Facebook leads** page that drives collection. |
| **Collector backend** | Firebase project `trustkeyper-rental-staging` (asia-south1), callable function `areaDiscovery` (Ajay's) | Stores areas, Facebook group lists, daily schedules and every collected record; filters posts by area; keeps only records with a usable Indian mobile number. |
| **Chrome extension** (this repo) | The admin's own Chrome, with Facebook signed in | Opens Facebook in a background tab, reads group pages and posts, reads/requests group membership. Has no database access and never sees tokens or passwords. |
| **Claude** (AI agent) | Claude sessions on Aman's account, with access to the desk tab through *Claude in Chrome*, to the code repo, and to the Mac folders | Builds and changes the desk and the extension, deploys, and runs one-off operations (bulk group imports, joining groups, checks). Not needed for the daily routine. |

```mermaid
flowchart LR
  subgraph Chrome["Admin's Chrome (Facebook signed in)"]
    Desk["Rental Desk page<br/>Facebook leads (discovery.js)"]
    Bridge["Extension content script<br/>bridge.js"]
    BG["Extension service worker<br/>background.js + plan/extract/groups/queue"]
    FBTab["Background Facebook tab"]
  end
  Desk -- "postMessage channel<br/>rentaldesk-browser-agent-v1" --> Bridge
  Bridge -- "chrome.runtime.sendMessage" --> BG
  BG -- "chrome.scripting on facebook.com" --> FBTab
  Desk -- "Firebase callable areaDiscovery<br/>(secondary app 'collector', email sign-in)" --> Collector[("Collector backend<br/>trustkeyper-rental-staging")]
  Desk -- "Firestore (desk project)" --> DeskDB[("Desk Firestore<br/>leads · config · fbPostSignals")]
  Claude["Claude (agent)"] -. "builds, deploys, one-off runs<br/>via Claude in Chrome + git" .-> Desk
  Claude -. "edits extension files on the Mac" .-> BG
```

## 1. The data flow of one collection run

1. **Trigger.** One of: the admin clicks *Fetch new leads now* / *Run all now*; the 9:00 AM daily schedule; or the desk's **auto-run timer** (every N hours while a desk tab is open, skipping 8:45–10:00).
2. **Plan.** The desk reads the schedule (area + sources) and the area's *selected* Facebook groups from the collector (`facebookGroups`).
3. **Read.** The desk asks the extension to `collect` (then `continue` in batches). The extension visits area searches, public posts and each selected group's feed and in-group search, scrolling until nothing new appears. Each batch returns ≤50 posts with `sourceUrl`, `text`, `listedAt`, `groupUrl`, image references.
4. **Notes taken in the browser (desk only):** before sending the batch on, the desk
   - records the **locality** each post mentions (Kondapur, Gachibowli, Financial District…) in `config/fbPostAreas`, keyed by post URL hash;
   - saves the **post wording** for broker learning in `fbPostSignals/{postKey}` (phone numbers masked, group, photo count, phone hash).
5. **Store.** The desk sends the batch to the collector (`captureBrowser`). The collector drops posts outside the area, ambiguous posts and posts without a usable mobile number, and stores the rest as records.
6. **Import into the desk.** `deskAutoImport` takes Telangana/Hyderabad records with a valid `^[6-9]\d{9}$` phone that are not rejected or rented, newest first, skipping anything older than the **lead age rule** (default 4 days, `config/fbSettings`). Each becomes a Tenant or Property lead; brokers are flagged by keywords or by one phone posting several homes. The lead keeps the original post link (`sourceUrl`, shown as "Facebook ↗").
7. **Area entitlement.** The lead's locality comes from the record, else from the note taken in step 4, else from the society name. Team members with area limits only see leads in their areas; admins see all.

## 2. Groups are joined per city, filtered per area

Decision (Aman, 30 Nov 2026): Facebook groups are joined and collected **at city level** (one list: *Hyderabad*, schedule #3). Posts are then split by the locality they mention, and each lead is shown only to the people entitled to that area. Area-level schedules (e.g. Gachibowli #2) still exist but are optional.

Group lists are managed on the desk (*Facebook leads → Facebook groups*): paste a list of links, or *Find groups* (keywords and/or 2–3 reference groups → pick from results → join only the ticked ones). Joining is always an explicit admin action.

## 3. Message protocol (desk ⇄ extension)

See [`PROTOCOL.md`](PROTOCOL.md). In short: the desk posts `{channel:'rentaldesk-browser-agent-v1', direction:'request', id, action, location, scope, …}` to its own window; `bridge.js` (content script on the desk origins only) forwards allowed actions to the service worker and posts the response back with the same `id`.

## 4. Where Claude fits

Claude is the builder and operator, not a runtime dependency.

- **Builds**: edits `public/index.html`, `discovery.js`, `discovery.css` in the desk repo and the files in this repo; deploys with `firebase deploy --only hosting[,firestore:rules]` to `trustkeyper-rental-desk`; commits to `staging`.
- **Operates** (when asked): drives the open desk tab through *Claude in Chrome* — e.g. `AreaDiscovery.bulkAssign(plan)` to load many groups into an area and schedule it, `AreaDiscovery.selectReadable(area, true)` to collect, `AreaDiscovery.joinMany(...)`; clicks *Join group* on Facebook pages when an admin authorises it.
- **Cannot**: open `chrome://extensions` (so the first reload to a new extension version is manual), type passwords, buy anything, or change the collector backend in production.
- **Saves tokens** by leaving routine work to the desk: the daily schedule and the auto-run timer run inside the browser with no AI involved. Codex/ChatGPT is a backup operator for the same buttons.

## 5. Rules that every part follows

- Only records with a usable Indian mobile number reach the desk; leads without one stay in the collector.
- No invented numbers or consent; no member directories; no contact-reveal clicks.
- Collector backend: staging project only (`trustkeyper-rental-staging`); no production deploy of collector functions.
- TK2 mobile app and `desk.trustkeyper.com` (Codex's desk) are never changed.
- Admins: `info@trustkeyper.com`, `amanmaheshwari900@gmail.com`, `ajay@trustkeyper.com`.

## 6. Broker pattern learning (started 30 Nov 2026)

- **Data**: `fbPostSignals/{postKey}` — masked post text, group, photos, phone hash, `listedAt`.
- **Labels from people**: *Mark as broker* → `broker`; *Remove broker tag* → `original`; a logged call on a Facebook lead not marked broker → `original`. The desk's own keyword flag is never used as a label.
- **Model**: word and word-pair Naive Bayes plus a few style features (length, emoji, caps, many BHK mentions), trained in the browser from the labelled docs.
- **Go-live**: 30 Mar 2027 — leads get a dashed *Maybe broker* / *Maybe original* tag (needs ≥30 labels of each). Progress and an admin preview switch are on *Facebook leads → Setup*.

## 7. Key files

| File | What |
|---|---|
| desk `public/discovery.js` | Facebook leads page: tabs, schedules, groups, wizards, bulk tools, auto-run, extension client (`agentRequest`) |
| desk `public/index.html` | Desk app; `deskImportDiscovery`, `deskAutoImport`, locality detection, broker learning (`BL`), area entitlement |
| desk `firestore.rules` | Access rules, incl. `fbPostSignals` and `config/*` |
| `extension/background.js` | Collection queue, group discovery, membership read/join, `reloadAgent` |
| `extension/plan.js` | Search routes per area / keywords; housing-name filter |
| `extension/extract.js`, `groups.js` | DOM readers for posts and group headers |
| `extension/bridge.js` | The only door between the desk page and the extension |
