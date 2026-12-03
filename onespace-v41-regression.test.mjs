import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = path.dirname(new URL(import.meta.url).pathname);
const read = n => fs.readFileSync(path.join(root, n), 'utf8');
const people = read('onespace-v41-people.js'), exec = read('onespace-v19-executive.js'), wake = read('aries-v21-wake.js');
const data = read('onespace-supabase-data.js'), html = read('index.html'), sw = read('sw.js'), fn = read('supabase/functions/aries-sender-scan/index.ts');
const sql = read('SUPABASE_V41_CONNECTION_CHECK.sql');
const checks = []; const check = (n, f) => checks.push([n, f]);

/* ---- load the real People module + the real executive script in a stub browser ---- */
function boot({ rows = [], contacts = [], accounts = [{ email: 'me@gmail.com' }], store = {}, fetchImpl } = {}) {
  const noop = () => {}; const listeners = {};
  const el = () => ({ addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], classList: { add: noop, remove: noop, toggle: noop }, appendChild: noop, remove: noop, insertAdjacentElement: noop, setAttribute: noop, style: {}, dataset: {} });
  const win = { addEventListener: (e, f) => (listeners[e] = f), dispatchEvent: () => true, localStorage: { getItem: () => null, setItem: noop }, ONESPACE_INTEGRATION_CONFIG: {}, onespaceActiveUserId: 'u1' };
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  const ctx = vm.createContext({ window: win, document: { readyState: 'complete', hidden: false, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: el(), createElement: el, addEventListener: noop, removeEventListener: noop, documentElement: el() }, navigator: {}, CSS: { escape: x => x }, setInterval: noop,
    localStorage: ls, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i?.detail; } }, setTimeout, clearTimeout, console, fetch: fetchImpl || (() => { throw new Error('no network'); }), emails: rows, accounts, contacts, tasks: [], events: [] });
  win.getOneSpaceSnapshot = () => ({ tasks: [], emails: rows.map(m => ({ ...m })), events: [], accounts });
  vm.runInContext(people, ctx);
  return { win, ctx, listeners, store, rows };
}
const now = Date.now(); let n = 0;
const mail = o => ({ id: 'm' + ++n, folder: 'inbox', unread: true, ts: now - 3600e3, threadId: 't' + n, to: 'me@gmail.com', ...o });
const sent = (to, thread) => mail({ id: 's' + ++n, folder: 'sent', outbound: true, to, threadId: thread, unread: false });

check('real people are recognised', () => {
  const { win } = boot({ rows: [sent('priya.nair@acme-corp.in', 'tp')], contacts: [['Dad', 'dad@outlook.com', '', 'manual']] });
  const P = win.OneSpacePeople, rows = [sent('priya.nair@acme-corp.in', 'tp')];
  for (const [name, email, subject] of [['Rahul Sharma', 'rahul.sharma92@gmail.com', 'Dinner tonight?'], ['Mom', 'sunita.k@yahoo.in', 'Call me'], ['Priya Nair', 'priya.nair@acme-corp.in', 'Contract draft'], ['Dad', 'dad@outlook.com', 'hi'], ['Amit Verma (Acme Corp)', 'amit.verma@acme.com', 'Re: proposal']])
    assert.equal(P.classify(mail({ name, email, subject }), rows).verdict, 'person', email);
});
check('bots, brands, alerts, relays, bulk-footer and header mail are never "person"', () => {
  const { win } = boot(); const P = win.OneSpacePeople;
  for (const m of [
    { name: 'Swiggy', email: 'noreply@swiggy.in', subject: 'Your order' }, { name: 'HDFC Bank Alerts', email: 'alerts@hdfcbank.net', subject: 'Debit alert' },
    { name: 'LinkedIn Jobs', email: 'jobs-listings@linkedin.com', subject: '5 new jobs' }, { name: 'Zomato Gold', email: 'hello@zomato.com', subject: 'Gold offer' },
    { name: 'Neil from Notion', email: 'neil@makenotion.com', subject: 'Tips' }, { name: 'Amit (via Google Docs)', email: 'drive-shares-noreply@google.com', subject: 'Doc shared' },
    { name: 'The Morning Brief', email: 'hello@morningbrief.com', subject: 'Daily digest' }, { name: 'Quora Digest', email: 'digest@quora.com', subject: 'Top stories' },
    { name: 'Acme Support', email: 'support@acme.com', subject: 'Ticket #4411' }, { name: 'Rahul', email: 'rahul@em.shop.com', subject: 'Sale' },
    { name: 'Ankit Jain', email: 'ankit.jain@gmail.com', subject: 'Your verification code is 482913' },
    { name: 'Rahul Sharma', email: 'rahul.sharma@gmail.com', subject: 'Hello', body: 'Great deals. To unsubscribe click here. © 2026 All rights reserved' },
    { name: 'Kiran Rao', email: 'kiran@bigco.com', subject: 'Hello', messageHeaders: { 'List-Unsubscribe': '<x>' } },
    { name: 'Jane', email: 'jane@gmail.com', subject: 'Hi', category: 'CATEGORY_PROMOTIONS' },
  ]) assert.notEqual(P.classify(mail(m), []).verdict, 'person', m.email);
});
check('a personal Gmail "CATEGORY_PERSONAL" mail is not wrongly rejected', () => {
  const { win } = boot(); assert.equal(win.OneSpacePeople.classify(mail({ name: 'Rahul Sharma', email: 'rahul.sharma@gmail.com', subject: 'Hello', category: 'CATEGORY_PERSONAL' }), []).verdict, 'person');
});
check('thin evidence is "uncertain" (kept out of the unseen list, shown in Needs your call)', () => {
  const { win } = boot(); assert.equal(win.OneSpacePeople.classify(mail({ name: '', email: 'john@acme.com', subject: 'Hi' }), []).verdict, 'uncertain');
});
check('your decision beats every rule and is remembered per login', () => {
  const store = {}; const { win } = boot({ store }); const P = win.OneSpacePeople;
  const bot = mail({ name: 'Swiggy', email: 'noreply@swiggy.in', subject: 'Your order' });
  assert.equal(P.classify(bot, []).verdict, 'automated'); P.setOverride('noreply@swiggy.in', 'person');
  assert.equal(P.classify(bot, []).verdict, 'person'); assert.ok(JSON.stringify(store).includes('noreply@swiggy.in'));
  P.setOverride('noreply@swiggy.in', null); assert.equal(P.classify(bot, []).verdict, 'automated');
});
check('human scan summarises the mailbox and separates people / automated / needs your call', async () => {
  const rows = [mail({ id: 'a', name: 'Rahul Sharma', email: 'rahul.sharma@gmail.com' }), mail({ id: 'b', name: 'Swiggy', email: 'noreply@swiggy.in' }), mail({ id: 'c', name: '', email: 'john@acme.com' }), sent('x@y.com', 'tz')];
  const { win } = boot({ rows }); const r = await win.OneSpacePeople.scan({ useAi: false });
  assert.equal(r.people.length, 1); assert.equal(r.automated.length, 1); assert.equal(r.uncertain.length, 1); assert.equal(r.unseenPeople, 1);
  assert.equal(win.OneSpacePeople.needsReview(rows).length, 1);
});
check('AI second opinion: only uncertain senders are sent, no body, cached verdict decides (confident only)', async () => {
  const rows = [mail({ id: 'a', name: '', email: 'john@acme.com', subject: 'Hi', body: 'SECRET BODY TEXT' }), mail({ id: 'b', name: 'Rahul Sharma', email: 'rahul.sharma@gmail.com' })];
  let sentBody = null;
  const { win } = boot({ rows, fetchImpl: async (url, init) => { sentBody = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ results: [{ address: 'john@acme.com', kind: 'person', confidence: 0.9, reason: 'one-to-one subject' }] }) }; } });
  win.ONESPACE_INTEGRATION_CONFIG.ariesSenderScanUrl = 'https://x/functions/v1/aries-sender-scan';
  win.onespaceAuthClient = { auth: { getSession: async () => ({ data: { session: { access_token: 't' } }, error: null }) } };
  const r = await win.OneSpacePeople.scan({ useAi: true });
  assert.deepEqual(sentBody.senders.map(s => s.address), ['john@acme.com']); assert.ok(!JSON.stringify(sentBody).includes('SECRET BODY'));
  assert.equal(r.people.length, 2); assert.equal(win.OneSpacePeople.classify(rows[0], rows).source, 'ai');
});
check('AI failure is non-fatal and reported', async () => {
  const rows = [mail({ id: 'a', name: '', email: 'john@acme.com' })];
  const { win } = boot({ rows, fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
  win.ONESPACE_INTEGRATION_CONFIG.ariesSenderScanUrl = 'https://x/f'; win.onespaceAuthClient = { auth: { getSession: async () => ({ data: { session: { access_token: 't' } }, error: null }) } };
  const r = await win.OneSpacePeople.scan({ useAi: true }); assert.equal(r.uncertain.length, 1); assert.match(r.aiNote, /not deployed/);
});
check('unseen mail from people is never aged out; seen-owed tracking keeps its 21-day window', () => {
  const old = (id, extra) => mail({ id, name: 'Rahul Sharma', email: `rahul.sharma${id}@gmail.com`, ts: now - 90 * 864e5, ...extra });
  const rows = [old('1'), old('2', { unread: false })];
  const { win, ctx } = boot({ rows }); win.getOneSpaceSnapshot = () => ({ tasks: [], emails: rows, events: [], accounts: [] });
  vm.runInContext(exec, ctx); const o = win.getOwedReplies();
  assert.equal(o.unseen.length, 1); assert.equal(o.seenOwed.length, 0);
});
check('executive list uses the People scan (a newsletter from a gmail address no longer counts)', () => {
  const rows = [mail({ id: 'n1', name: 'Rahul', email: 'rahul@gmail.com', subject: 'Hi', body: 'click to unsubscribe from deals' }), mail({ id: 'p1', name: 'Meera Joshi', email: 'meera.joshi@gmail.com', subject: 'Lunch?' })];
  const { win, ctx } = boot({ rows }); win.getOneSpaceSnapshot = () => ({ tasks: [], emails: rows, events: [], accounts: [] });
  vm.runInContext(exec, ctx); assert.deepEqual(win.getOwedReplies().unseen.map(m => m.id), ['p1']);
});
check('Overview: no 6-row / 12-task cap, Seen + Scan people + review chip + overdue label exist', () => {
  assert.ok(!exec.includes('unseen.slice(0, 6)') && !exec.includes('rows.slice(0,12)'));
  for (const s of ['data-ceo-mail-seen', 'ceoScanPeople', 'ceoReviewChip', 'ceo-late', 'onespace:people-updated']) assert.ok(exec.includes(s), s);
  assert.ok(wake.includes('!isUnseenMail(m)'));
});
check('older email-derived tasks are kept when their source mail left the mailbox (no View email link)', () => {
  assert.ok(data.includes('sourceMissing:true') && html.includes('t.sourceMissing'));
});
check('Edge Function: auth, no body fields, JSON-only answer, allowed addresses only', () => {
  for (const s of ['auth.startsWith("Bearer ")', 'ANTHROPIC_API_KEY', 'allowed.has(r.address)', '.slice(0, 20)', 'ARIES_SCAN_MODEL']) assert.ok(fn.includes(s), s);
  assert.ok(!/body_text|bodyText|s\?\.body\b/.test(fn));
});
check('wiring: people script before executive, CSS, config URL, service worker', () => {
  assert.ok(html.indexOf('onespace-v41-people.js') < html.indexOf('onespace-v19-executive.js?v=41.0') && html.includes('onespace-v41-people.css'));
  assert.ok(read('integrations-config.js').includes("ariesSenderScanUrl: fn('aries-sender-scan')"));
  assert.ok(/onespace-v41-people-1/.test(sw) && sw.includes('onespace-v41-people.js'));
});
check('connection-check SQL is a single statement', () => { const body = sql.replace(/--.*$/gm, '').trim(); assert.equal((body.match(/;/g) || []).length, 1); assert.ok(body.endsWith(';')); });
check('all changed scripts parse', () => { for (const f of ['onespace-v41-people.js', 'onespace-v19-executive.js', 'aries-v21-wake.js', 'onespace-supabase-data.js', 'integrations-config.js', 'sw.js']) new vm.Script(read(f), { filename: f }); });

let failed = 0;
for (const [name, f] of checks) { try { await f(); console.log('  ok  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + (e.message || e).split('\n')[0]); } }
console.log(failed ? `\n${failed} FAILED` : `\nOneSpace V41 regression: ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
