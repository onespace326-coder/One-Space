# OneSpace V39 — Overview & Executive Command Center rebuild

## Changes
- Executive Command Center rebuilt as one compact card: header (greeting, summary, actions) + Task Control | Received Mail. Welcome strip removed.
- Attention Radar removed.
- Received Mail shows only UNSEEN mail from real people not yet replied to. Seen messages leave the list; Aries keeps tracking them and reminds you (seen: every 2h, unopened: every 4h, last 21 days) until you reply or press Ignore. Reminders run while OneSpace is open; quiet hours 22:00-07:00 are silent.
- Real-person filter (`window.isRealPersonMail`): rejects no-reply/role addresses, bulk platforms, promotions, OTP/unsubscribe mail and bulk headers; people you have written to always count.
- Task buttons: Completed = green, Ignore = red.
- "Needs your attention": distinct important emails (one per thread) with a live count badge that pulses on change.
- Aries answers "who do I need to reply to?" in chat (works with conversational AI off); tapping the tracking line plays the reminder.
- Fixed phone/narrow-window layout (<=760px): the app shell was forced to a 2-column grid, squeezing pages into ~206px.
- Removed the empty overview grid cell; compact planner.

## Deploy
Extract over the repo root, deploy, hard-refresh (service worker `onespace-v39-overview-command-1`). No SQL migration.

## Verification
`node onespace-v39-regression.test.mjs` (13 checks) and `node onespace-v38-regression.test.mjs` (36 checks) pass. Headless-browser checks done with sample data. Not tested: live Supabase task save, real Gmail data, spoken audio, cross-device ignore state (stored per browser).
