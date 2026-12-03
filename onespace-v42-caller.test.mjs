import fs from 'node:fs'; import assert from 'node:assert/strict';
const md = fs.readFileSync('./supabase/functions/google-sync/CRON_PATCH.md','utf8');
const block = md.match(/```ts\n(function safeEqual[\s\S]*?)```/)[1]
  .replace(/: string/g,'').replace(/: JsonObject/g,'').replace(/: Request/g,'').replace(/: boolean/g,'').replace(/\): Promise<.*?>/g,')');
let env = {}; const Deno = { env: { get: k => env[k] } };
class HttpError extends Error { constructor(m, s=400){ super(m); this.status=s; } }
const authedUser = async () => ({ id: 'browser-user' });
const callerFor = new Function('Deno','HttpError','authedUser','TextEncoder', block + '; return callerFor;')(Deno, HttpError, authedUser, TextEncoder);
const req = h => ({ headers: { get: k => h[k] ?? null } });
const SECRET = 'a'.repeat(40), UID = '00000000-0000-0000-0000-00000000000a';
env = { ONESPACE_CRON_SECRET: SECRET };
assert.deepEqual(await callerFor(req({}), {}), { id: 'browser-user' });                       // browser path unchanged
assert.deepEqual(await callerFor(req({ 'x-onespace-cron-secret': SECRET }), { userId: UID }), { id: UID });
await assert.rejects(callerFor(req({ 'x-onespace-cron-secret': 'b'.repeat(40) }), { userId: UID }), e => e.status === 401);
await assert.rejects(callerFor(req({ 'x-onespace-cron-secret': SECRET }), { userId: 'nope' }), e => e.status === 400);
env = { ONESPACE_CRON_SECRET: 'short' };
await assert.rejects(callerFor(req({ 'x-onespace-cron-secret': 'short' }), { userId: UID }), e => e.status === 401);   // weak secret refused
env = {};
await assert.rejects(callerFor(req({ 'x-onespace-cron-secret': 'x' }), { userId: UID }), e => e.status === 401);       // no secret configured
console.log('callerFor: 6 checks passed');
