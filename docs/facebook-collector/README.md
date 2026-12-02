# TrustKeyper — Facebook Collector (Chrome extension)

The Chrome extension that lets the **TrustKeyper Rental Desk** (`rentaldesk.trustkeyper.com`) read rental posts from Facebook groups using the signed-in Facebook account in the same Chrome profile.

- Code: [`browser-extension/`](../../browser-extension/) — Manifest V3, version **0.4.7**
- What changed and why: [`browser-extension/CHANGELOG.md`](../../browser-extension/CHANGELOG.md)
- How the desk, the collector backend, this extension and Claude work together: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Message protocol between the desk page and the extension: [`PROTOCOL.md`](PROTOCOL.md)
- Day-to-day operating notes and known limits: [`OPERATIONS.md`](OPERATIONS.md)

Branch policy: work on `staging`; `main` is fast-forwarded from `staging` only after review.

## Install (one time)

1. Open `chrome://extensions` and switch on **Developer mode**.
2. **Load unpacked** → choose the `browser-extension/` folder (the folder that contains `manifest.json`).
3. Use the Chrome profile where Facebook is signed in. Open the desk → **Facebook leads → Setup**; the card should say *Connected · 0.4.7*.

## Update

- From 0.4.7 on, the desk has an **Apply extension update** button (Setup tab). It asks the extension to reload itself from its folder (`reloadAgent`), then refreshes the desk.
- Before 0.4.7 the only way is `chrome://extensions` → reload ↻ on *Rental Desk Browser Collector*, then refresh the desk tab.

## What it does not do

- It never sees Firebase tokens, cookies or passwords. The desk talks to it only through `window.postMessage` on the desk's own origin.
- It does not read member directories or click "reveal contact" controls.
- It joins a group only when an admin explicitly asks (`joinGroups` requires `confirmJoin: true`).
