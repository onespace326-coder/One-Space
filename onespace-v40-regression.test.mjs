import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = path.dirname(new URL(import.meta.url).pathname);
const read = n => fs.readFileSync(path.join(root, n), 'utf8');
const rt = read('onespace-v40-realtime.js'), data = read('onespace-supabase-data.js'), sched = read('scheduled-tasks.js');
const live = read('onespace-v20-live.js'), html = read('index.html'), sw = read('sw.js'), sql = read('SUPABASE_V40_REALTIME.sql');
const checks = []; const check = (n, f) => { checks.push([n, f]); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- behavioural: run the realtime module against a fake Supabase client ---------- */
function boot() {
  const listeners = {}; const doc = { hidden: false, getElementById: () => null, addEventListener: (e, f) => (listeners['doc:' + e] = f) };
  const registered = []; let statusCb = null; let removed = 0;
  const channel = { on(type, filter, cb) { registered.push({ filter, cb }); return channel; }, subscribe(cb) { statusCb = cb; return channel; } };
  const loads = []; let loadImpl = async () => {};
  const win = {
    onespaceActiveUserId: null,
    onespaceAuthClient: { channel: () => channel, removeChannel: () => { removed++; } },
    onespaceCloud: { load: async (o) => { loads.push(o); await loadImpl(); } },
    addEventListener: (e, f) => (listeners[e] = f), dispatchEvent: () => true
  };
  const ctx = vm.createContext({ window: win, document: doc, navigator: { onLine: true }, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i?.detail; } }, setTimeout, clearTimeout, setInterval, clearInterval, console });
  vm.runInContext(rt, ctx);
  return { win, listeners, registered, loads, getStatus: () => statusCb, setLoad: f => (loadImpl = f), removed: () => removed };
}

check('subscribes to the six data tables with a user filter, plus an unfiltered DELETE listener, and never connected_accounts', async () => {
  const b = boot(); b.listeners['onespace:authenticated']({ detail: { user: { id: 'u1' } } });
  const tables = new Set(b.registered.map(r => r.filter.table));
  assert.deepEqual([...tables].sort(), ['calendar_events', 'contacts', 'daily_notes', 'drive_files', 'email_messages', 'tasks']);
  assert.equal(b.registered.filter(r => r.filter.filter === 'user_id=eq.u1').length, 6);
  assert.equal(b.registered.filter(r => r.filter.event === 'DELETE' && !r.filter.filter).length, 6);
});
check('a burst of events becomes one fresh, background reload', async () => {
  const b = boot(); b.listeners['onespace:authenticated']({ detail: { user: { id: 'u1' } } });
  for (let i = 0; i < 6; i++) b.registered[0].cb({});
  await sleep(700);
  assert.equal(b.loads.length, 1); assert.equal(b.loads[0].fresh, true); assert.equal(b.loads[0].background, true);
});
check('an event that arrives while a load is running triggers one more load (no stale screen)', async () => {
  const b = boot(); b.listeners['onespace:authenticated']({ detail: { user: { id: 'u1' } } });
  b.setLoad(() => sleep(300));
  b.registered[0].cb({}); await sleep(450);          // load #1 starts at ~350ms and runs until ~650ms
  b.registered[1].cb({}); await sleep(1300);         // event lands mid-load
  assert.equal(b.loads.length, 2);
});
check('status moves connecting -> live on SUBSCRIBED and -> polling on CHANNEL_ERROR; failed reload does not throw', async () => {
  const b = boot(); b.listeners['onespace:authenticated']({ detail: { user: { id: 'u1' } } });
  assert.equal(b.win.__onespaceRealtimeMode, 'connecting');
  b.getStatus()('SUBSCRIBED'); assert.equal(b.win.__onespaceRealtimeMode, 'live');
  b.getStatus()('CHANNEL_ERROR', { message: 'x' }); assert.equal(b.win.__onespaceRealtimeMode, 'polling');
  b.setLoad(async () => { throw new Error('network'); }); b.win.onespaceRealtime.refreshNow(); await sleep(50);
});
check('sign-out removes the channel', async () => {
  const b = boot(); b.listeners['onespace:authenticated']({ detail: { user: { id: 'u1' } } });
  b.listeners['onespace:signed-out'](); assert.equal(b.removed(), 1);
});

/* ---------- static: the audit fixes ---------- */
check('saveTask date regex matches YYYY-MM-DD (was a literal backslash-d regex)', () => {
  assert.ok(data.includes('/^\\d{4}-\\d{2}-\\d{2}$/.test(label)')); assert.ok(!data.includes('/^\\\\d{4}'));
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test('2026-12-03'));
});
check('load() supports fresh and background reloads; background failures never clear the screen', () => {
  assert.ok(data.includes('async function load(options={})') && data.includes('options.fresh') && data.includes('if(!options.background)clearWorkspaceState()'));
});
check('Google pull honours the setting: 2 min default, 1 min floor (was forced to >=5 min)', () => {
  assert.ok(data.includes('raw===null?120000') && data.includes('Math.max(60000,requestedMs)') && !data.includes('Math.max(300000,requestedMs)'));
  assert.ok(live.includes('return 120000') && live.includes('Math.max(60000, v)'));
  assert.ok(!/value="15000"|value="30000"/.test(live));
});
check('Sync now awaits the real sync; auto polls use background reload', () => {
  assert.ok(live.includes("await window.onespaceCloud.syncGoogle({ mode: 'manual' })") && !live.includes('sync.click()'));
  assert.ok(data.includes("load({background:request.mode==='poll'})"));
});
check('mail read/star/archive/open write through to Gmail and survive a racing reload (overlay)', () => {
  assert.ok(data.includes('__onespaceMailOverlay') && sched.includes('window.onespaceGmailAction') && sched.includes('window.openMail = function'));
  assert.ok((sched.match(/holdOverlay\(/g) || []).length >= 5);
});
check('first data load of a session is a baseline: Aries does not read out existing unread mail', () => {
  assert.ok(live.includes('baselineDone'));
});
check('SQL publishes six tables and excludes connected_accounts', () => {
  assert.ok(/ARRAY\['email_messages','calendar_events','tasks','drive_files','contacts','daily_notes'\]/.test(sql)); assert.ok(!/ARRAY\[[^\]]*connected_accounts/.test(sql));
  assert.equal(read('supabase/migrations/202611070001_v40_enable_realtime.sql'), sql);
});
check('realtime script is loaded by index.html and cached by the service worker (V40)', () => {
  assert.ok(html.includes('onespace-v40-realtime.js')); assert.ok(/onespace-v(40-realtime|41-people)-1/.test(sw) && sw.includes('onespace-v40-realtime.js'));
});
check('all changed scripts parse', () => { for (const f of ['onespace-v40-realtime.js', 'onespace-supabase-data.js', 'scheduled-tasks.js', 'onespace-v20-live.js', 'sw.js']) new vm.Script(read(f), { filename: f }); });

let failed = 0;
for (const [n, f] of checks) { try { await f(); console.log('  ok  ' + n); } catch (e) { failed++; console.log('FAIL  ' + n + '\n      ' + e.message); } }
console.log(failed ? `\n${failed} FAILED` : `\nOneSpace V40 regression: ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
