# OneSpace V40 — Realtime sync audit & fix

## What the audit found (why things were not updating)
1. **No realtime path at all.** The screen reloaded from the database only after a Google pull (every 5 min) or a manual sync. Anything written by another device, the Aries server scan or the sync function stayed invisible until then.
2. **Sync-rate control was wrong.** The Overview offered 15 s / 30 s / 1 min, but the data layer silently forced the interval to at least 5 min.
3. **Mail actions reverted.** Opening a mail from the Overview "recent emails" list marked it read only in the browser; Gmail stayed unread and the next reload put it back as unread. Read/star/archive/trash also could be undone by a reload that landed before the server finished writing.
4. **Reloads were destructive on failure.** One failed request cleared emails, tasks and events from the screen.
5. **"Sync now" showed "Synced just now" even if the sync failed** (it clicked a button without waiting).
6. **Date bug:** the task-save date check used a regex that could never match `YYYY-MM-DD`, so tasks saved with only a date string lost their deadline.
7. A reload started before a change could be joined by a later request, so the newer change was missed.

## What V40 changes
- `onespace-v40-realtime.js` (new): Supabase Realtime on emails, calendar, tasks, Drive, contacts and notes (own rows only) -> debounced single reload; 30 s database re-check as fallback; immediate catch-up on tab focus / network return; automatic reconnect with back-off. Status line in the Overview live bar: Live / Checking every 30 s / Offline.
- `load({fresh,background})`: never joins a stale in-flight load; background reloads keep the current screen if a request fails.
- Google pull: honours the setting (default 2 min, 1 min floor). Options are now 1 / 2 / 5 / 15 min / Off.
- Mail: Overview open-mail now writes through to Gmail; optimistic changes are held for 90 s so a racing reload cannot revert them.
- Aries does not read out all existing unread mail on first load.
- Task date regex fixed.

## Deploy (order matters)
1. Run `SUPABASE_V40_REALTIME.sql` once in the Supabase SQL editor (also in `supabase/migrations/`). Without it the app still updates within 30 s; with it, instantly.
2. Extract over the repo root, deploy, hard-refresh (cache `onespace-v40-realtime-1`).

## Not covered (needs the backend, which is not in this ZIP)
- **True instant Gmail arrival** needs Gmail push (users.watch + Pub/Sub -> an Edge Function that writes `email_messages`). Today new Gmail is fetched by the Google pull (>= 1 min). Once rows are written, V40 shows them instantly.
- The `google-mail-action-OneSpace` function must also update the `email_messages` row (is_read / folder / starred); the browser has no write access to that table. If it does not, read state can flip back after the 90 s hold.
- `connected_accounts` is not on Realtime (column-limited access since V23); its sync time refreshes with each sync and the 30 s check.
- Ignored-mail IDs and notification "seen" state are still per-browser.

## Verification
`node onespace-v40-regression.test.mjs` (14 checks incl. realtime behaviour against a fake client), V39 (13) and V38 suites pass. V37/V32 suites pin their own release versions and already failed on the V39 package. Not tested: live Supabase Realtime, real Gmail, a real browser.
