# Operations

## Daily
- Keep one desk tab open in the Chrome profile where Facebook is signed in. The **9:00 AM** schedule and the **auto-run** (default every 3 h) collect without anyone clicking.
- Settings: *Facebook leads → Setup → Collection rules* (lead age in days, auto-run on/off and interval). Stored in desk Firestore `config/fbSettings`; the last auto-run time is in `config/fbAutoRun` so two open tabs do not both run.

## State on 30 Nov 2026
- City list **Hyderabad** (schedule #3): 110 groups — 104 joined, 12 waiting for admin approval, a few unreadable; 100 selected for collection.
- Area schedule **Gachibowli** (#2) still active; **Mayur Vihar** (#1, Delhi test) paused.
- Collector account signed in on the desk: `ajay@trustkeyper.com`.

## When something looks stuck
| Symptom | Cause | Fix |
|---|---|---|
| Every extension request times out | Extension was reloaded; the desk tab still has the old bridge | Refresh the desk tab |
| "Finish the current browser collection…" | A collection session is still open in the extension | Let it finish, or pause it (`AreaDiscovery.releaseAgent(area)` from the console) |
| Group shows *Not checked* | Facebook rendered slowly | *Check access & collect now* later |
| Join reports `access_blocked` | Known extension misread | Open the group and click *Join group* |
