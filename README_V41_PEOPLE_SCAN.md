# OneSpace V41 — People scan, persistent unseen mail & tasks, connection check

- **Auto scan:** every sender is scored (address, name, domain, headers, unsubscribe footer, your replies/contacts, repeat-sender-never-answered). Result: person / automated / uncertain. Only "person" appears in *Unseen from people*; "uncertain" waits under **Needs your call**.
- **AI second opinion (optional):** new Edge Function `supabase/functions/aries-sender-scan` (deploy like aries-chat; uses ANTHROPIC_API_KEY, model `ARIES_SCAN_MODEL`, default claude-haiku-5-5). Sends only address, display name, up to 3 subjects and yes/no flags — never the body. Without it the rules still work.
- **Human scan:** **Scan people** button in the Received Mail card: rescans the whole mailbox, shows People / Automated / Needs your call, one tap to overrule. Your decision always wins; stored per login in this browser.
- **Unseen mail stays until marked:** removed the 21-day cut-off and the 6-row cap for unseen mail from people (scrolls). New **Seen** button (marks read in Gmail). Reminders no longer age out unseen mail.
- **Previous tasks stay until marked:** removed the 12-task cap; overdue tasks show "OVERDUE Nd"; email-derived tasks are no longer hidden when their source mail left the synced mailbox (shown without a View email link).
- **SQL check:** `SUPABASE_V41_CONNECTION_CHECK.sql` — one read-only query (tables, columns, RLS, realtime, upsert keys, storage bucket, task functions, token safety, data flow).

Deploy: extract over repo root, deploy, hard-refresh (cache `onespace-v41-people-1`); optionally `supabase functions deploy aries-sender-scan`.
Limits: overrides/ignores are per browser; SQL check's row counts use query_to_xml (standard on Supabase, not testable in my sandbox); AI function untested against the live API.
Tests: `node onespace-v41-regression.test.mjs` (16), V40 (14), V39 (13), V38 (36) pass.
