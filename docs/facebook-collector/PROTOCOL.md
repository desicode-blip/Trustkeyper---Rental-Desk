# Desk ⇄ extension protocol

Channel: `rentaldesk-browser-agent-v1`, over `window.postMessage` on the desk's own origin. Only these origins load `bridge.js`: `rentaldesk.trustkeyper.com`, `trustkeyper-rental-desk.web.app`, `trustkeyper-rental-staging.web.app`.

Request (desk → bridge):
```js
{channel, direction: 'request', id /* 16–80 chars */, action, location, scope /* 32 hex, per admin */,
 sessionId?, groups?, confirmJoin?, batchId?, daily?, restart?, keywords?}
```
Response (bridge → desk): `{channel, direction: 'response', id, result | error}`. On load the bridge also posts `{direction: 'ready', version}`.

| Action | Purpose | Notes |
|---|---|---|
| `ping` | Health + version + features | `features` includes `group_keywords` from 0.4.3 |
| `collect` / `continue` | Start or resume a collection session for an area; returns a batch of posts | Resumes the saved session for the same area/scope |
| `ack` | Confirm a batch was stored | Required before the next batch is released |
| `pause` / `cancel` | Stop a session (pause keeps progress) | Needs `sessionId` |
| `discoverGroups` | Search Facebook for groups | `keywords` (≤10) from 0.4.3; results need `ackDiscovery` |
| `ackDiscovery` | Confirm a discovery batch | |
| `inspectGroups` | Read name, visibility, membership of ≤3 groups | |
| `joinGroups` | Click *Join* on ≤3 groups | Requires `confirmJoin: true` |
| `reloadAgent` | Reload the extension from disk | From 0.4.4 |

Errors the desk handles specially: `EXTENSION_RELOADED` / *context invalidated* → banner "Refresh this page"; *Finish the current browser collection* / *A browser operation is already running* → wait and retry; `login_required` / `access_blocked` → stop and ask the admin to check Facebook.
