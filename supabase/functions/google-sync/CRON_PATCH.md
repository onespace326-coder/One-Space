# google-sync: allow the scheduled (server-to-server) caller

Two edits to your existing `google-sync/index.ts`. Everything else stays as it is.

## Edit 1 — add these two helpers directly after the `authedUser` function

```ts
function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Scheduled call (pg_cron -> pg_net) proves itself with a shared secret instead of a user token.
// The browser path is unchanged: no secret header -> normal user sign-in check.
async function callerFor(req: Request, input: JsonObject) {
  const presented = req.headers.get("x-onespace-cron-secret") || "";
  if (!presented) return await authedUser(req);

  const secret = Deno.env.get("ONESPACE_CRON_SECRET") || "";
  if (secret.length < 32 || !safeEqual(presented, secret)) {
    throw new HttpError("Invalid scheduler credentials.", 401);
  }
  const id = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new HttpError("userId must be a UUID for a scheduled sync.", 400);
  }
  return { id };
}
```

## Edit 2 — in `Deno.serve`, replace

```ts
    const user = await authedUser(req);

    userId = user.id;

    const input = await req.json().catch(() => ({}));
```

with

```ts
    const input = await req.json().catch(() => ({}));

    const user = await callerFor(req, input);

    userId = user.id;
```

## Deploy

1. Set the secret (same value you paste into SUPABASE_V42_SERVER_SYNC.sql):
   `supabase secrets set ONESPACE_CRON_SECRET=<your 32+ character secret>`
   (or Dashboard > Edge Functions > Secrets)
2. Redeploy WITHOUT gateway JWT verification, because the scheduler has no user token and the function
   now authenticates every call itself (user token, or the secret):
   `supabase functions deploy google-sync --no-verify-jwt`
   (Dashboard: function settings > turn "Verify JWT" off.) Browser sync keeps working unchanged.
3. Run SUPABASE_V42_SERVER_SYNC.sql.

Security notes: a wrong/missing secret gets 401; the account is still looked up with `.eq("user_id", userId)`,
so a scheduled call can only touch an account that belongs to the given user.

---

# Part 2 — self-heal stale page cursors + clearer login error (V42b)

Why: `swyamsanchit987@gmail.com` has been failing with "Invalid Value" since Nov 17 while holding a saved
`gmailFullSyncPageToken` and `driveFullSyncPageToken`. Google stops accepting an old page token, and the function
retries the same dead token on every sync, so it can never recover. The healthy accounts hold the same kind of
cursor, just a recent one.

## Edit 3 — Gmail full scan (inside `syncGmail`, the `if (runFull) {` block)

Replace

```ts
    let pageToken: string | null = startToken;
    let pages = 0;

    // V39: one page (50 messages) per invocation.
    do {
      const page = await listGmailMessages(
        access,
        pageToken,
      );
```

with

```ts
    let pageToken: string | null = startToken;
    let pages = 0;
    let tokenRestarted = false;

    // V39: one page (50 messages) per invocation.
    do {
      let page: AnyRow;
      try {
        page = await listGmailMessages(access, pageToken);
      } catch (error) {
        // V42b: Google no longer accepts the saved page token (400). Drop it and restart the scan;
        // upserts are idempotent, so nothing is duplicated.
        if (error instanceof GoogleApiError && error.status === 400 && pageToken) {
          pageToken = null;
          tokenRestarted = true;
          delete metadata.gmailFullSyncPageToken;
          page = await listGmailMessages(access, null);
        } else {
          throw error;
        }
      }
```

and in the same block, in the `if (fetched.throttled) {` branch, change `if (startToken) {` to

```ts
      if (startToken && !tokenRestarted) {
```

## Edit 4 — Drive full scan (inside `syncDrive`)

Replace (it is the one that uses `pageUrl.toString()`)

```ts
      const result = await googleJson(
        pageUrl.toString(),
        access,
      );
```

with

```ts
      let result: AnyRow;
      try {
        result = await googleJson(pageUrl.toString(), access);
      } catch (error) {
        // V42b: stale saved page token -> restart the file scan instead of failing forever.
        if (error instanceof GoogleApiError && error.status === 400 && page === 0 && fullPage) {
          delete metadata.driveFullSyncPageToken;
          pageUrl.searchParams.delete("pageToken");
          result = await googleJson(pageUrl.toString(), access);
        } else {
          throw error;
        }
      }
```

## Edit 5 — say WHY Google refused the login (replaces the vague "Bad Request")

Replace

```ts
      throw new Error(
        token.error_description ||
        token.error ||
        "Could not refresh the Google access token. Reconnect this account if Google revoked its refresh token.",
      );
```

with

```ts
      throw new Error(
        `Google refused the saved login for this account (${token.error || "unknown"}: ${token.error_description || "no detail"}). Reconnect this Google account in OneSpace.`,
      );
```

After redeploying, `onespace326@gmail.com` will show the real reason (for example `invalid_grant`) instead of "Bad Request".
