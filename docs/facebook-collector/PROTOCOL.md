# Desk ⇄ extension protocol

Channel: `rentaldesk-browser-agent-v1`, over `window.postMessage` on the desk's own origin. Only these origins load `bridge.js`: `rentaldesk.trustkeyper.com`, `trustkeyper-rental-desk.web.app`, `trustkeyper-rental-staging.web.app`.

Request (desk → bridge):
```js
{channel, direction: 'request', id /* 16–80 chars */, action, location, scope /* 32 hex, per admin */,
 sessionId?, groups?, confirmJoin?, batchId?, daily?, restart?, keywords?, maxAgeDays?}
```
Response (bridge → desk): `{channel, direction: 'response', id, result | error}`. On load the bridge also posts `{direction: 'ready', version}`.

| Action | Purpose | Notes |
|---|---|---|
| `ping` | Health + version + features | `features` includes `group_keywords` from 0.4.3 |
| `collect` / `continue` | Start or resume a collection session for an area; returns a batch of posts | Resumes the saved session for the same area/scope. From 0.4.5 `keywords` add a public post search per keyword (`features` has `post_keywords`). From 0.4.6 `maxAgeDays` (1–60, default 7) drops older posts; each post carries `listedAt`, the session reports `staleSkipped` |
| `ack` | Confirm a batch was stored | Required before the next batch is released |
| `pause` / `cancel` | Stop a session (pause keeps progress) | Needs `sessionId` |
| `discoverGroups` | Search Facebook for groups | `keywords` (≤10) from 0.4.3; results need `ackDiscovery` |
| `ackDiscovery` | Confirm a discovery batch | |
| `inspectGroups` | Read name, visibility, membership of ≤3 groups | |
| `joinGroups` | Click *Join* on ≤3 groups | Requires `confirmJoin: true` |
| `reloadAgent` | Reload the extension from disk | From 0.4.4 |

Errors the desk handles specially: `EXTENSION_RELOADED` / *context invalidated* → banner, then the desk refreshes itself when idle (from desk v166); *Finish the current browser collection* / *A browser operation is already running* → wait and retry; `login_required` / `access_blocked` → stop and ask the admin to check Facebook.

## Updates while desk tabs are open (0.4.7)

A reloaded extension leaves the *old* `bridge.js` running in tabs that were already open; it throws *Extension context invalidated*. Since 0.4.7:
- `background.js` listens to `chrome.runtime.onInstalled` and injects the new `config.js` + `bridge.js` into open desk tabs.
- `bridge.js` sets `window.__rdBridge` to its version; an older copy in the same page sees a different value and stays silent.
- The desk compares each `ready` version with the first one it saw; on a change it refreshes once nothing is running.
