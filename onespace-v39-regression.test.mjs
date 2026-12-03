import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = path.dirname(new URL(import.meta.url).pathname);
const read = n => fs.readFileSync(path.join(root, n), 'utf8');
const html = read('index.html'), exec = read('onespace-v19-executive.js'), wake = read('aries-v21-wake.js');
const intel = read('aries-intelligence.js'), css = read('onespace-v39-overview.css'), sw = read('sw.js');
const checks = []; const check = (n, f) => { f(); checks.push(n); };

/* ---- load the executive script in a stub browser to test the real-person detector ---- */
let snap = { tasks: [], emails: [], events: [], accounts: [] };
const noop = () => {};
const el = () => ({ addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], classList: { add: noop, remove: noop, toggle: noop }, appendChild: noop, insertAdjacentElement: noop, setAttribute: noop, style: {}, dataset: {} });
const win = { getOneSpaceSnapshot: () => snap, addEventListener: noop, localStorage: { getItem: () => null, setItem: noop }, Notification: undefined };
const ctx = vm.createContext({ window: win, document: { readyState: 'complete', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: el(), createElement: el, addEventListener: noop }, localStorage: win.localStorage, console, setInterval: noop, setTimeout: noop, clearTimeout: noop, navigator: {}, CSS: { escape: s => s }, Notification: undefined });
vm.runInContext(exec, ctx);
const mail = (o) => ({ id: o.id || Math.random().toString(36).slice(2), folder: 'inbox', unread: true, ts: Date.now() - 3600e3, threadId: o.threadId || o.id, ...o });
const real = m => win.isRealPersonMail(mail(m));

check('real people are recognised (friends, colleagues, public-provider contacts)', () => {
  assert.equal(real({ name: 'Rahul', email: 'rahul.sharma92@gmail.com', subject: 'Dinner tonight?' }), true);
  assert.equal(real({ name: 'Priya Nair', email: 'priya.nair@acme-corp.in', subject: 'Contract draft' }), true);
  assert.equal(real({ name: 'Mom', email: 'sunita.k@yahoo.in', subject: 'Call me' }), true);
});
check('bots, newsletters, notifications and role mailboxes are rejected', () => {
  for (const m of [
    { name: 'Amazon', email: 'no-reply@amazon.in', subject: 'Your order' },
    { name: 'LinkedIn', email: 'invitations@linkedin.com', subject: 'You have a new invitation' },
    { name: 'Swiggy', email: 'noreply@swiggy.in', subject: 'Offer' },
    { name: 'HDFC Bank Alerts', email: 'alerts@hdfcbank.net', subject: 'Debit alert' },
    { name: 'Acme Support', email: 'support@acme.com', subject: 'Ticket #4411' },
    { name: 'The Morning Brief', email: 'hello@morningbrief.com', subject: 'Daily digest' },
    { name: 'Rahul', email: 'rahul@em.shop.com', subject: 'Sale' },
    { name: 'Jane Roe', email: 'jane@gmail.com', subject: 'Hi', messageHeaders: { 'List-Unsubscribe': '<mailto:u@x.com>' } },
    { name: 'Jane Roe', email: 'jane@gmail.com', subject: 'Hi', category: 'CATEGORY_PROMOTIONS' },
    { name: 'Dev Patel', email: 'dev@gmail.com', subject: 'Your verification code is 482913' },
  ]) assert.equal(real(m), false, m.email + ' must not count as a real person');
});
check('someone you already wrote to counts as real, but bulk headers still win', () => {
  snap = { ...snap, emails: [mail({ id: 's1', folder: 'sent', outbound: true, to: 'ops@vendor.com', email: 'me@x.com' })] };
  assert.equal(win.isRealPersonMail(mail({ name: 'Ops Desk', email: 'ops@vendor.com', subject: 'Re: quote' })), true);
  assert.equal(win.isRealPersonMail(mail({ name: 'Ops Desk', email: 'ops@vendor.com', subject: 'x', messageHeaders: { precedence: 'bulk' } })), false);
});
check('owed replies: unseen list vs seen-but-unreplied, replies and ignores remove people', () => {
  snap = { tasks: [], accounts: [], events: [], emails: [
    mail({ id: 'a', name: 'Rahul', email: 'rahul@gmail.com', subject: 'Unseen one', unread: true }),
    mail({ id: 'b', name: 'Meera', email: 'meera@gmail.com', subject: 'Seen, not replied', unread: false, threadId: 'tb' }),
    mail({ id: 'c', name: 'Karan', email: 'karan@gmail.com', subject: 'Replied', unread: true, threadId: 'tc', ts: Date.now() - 7200e3 }),
    mail({ id: 'c-out', folder: 'sent', outbound: true, threadId: 'tc', to: 'karan@gmail.com', ts: Date.now() - 3600e3 }),
    mail({ id: 'd', name: 'Newsletter', email: 'news@brand.com', subject: 'Deals', unread: true }),
  ] };
  const o = win.getOwedReplies();
  assert.deepEqual(o.unseen.map(m => m.id), ['a']);
  assert.deepEqual(o.seenOwed.map(m => m.id), ['b']);
  win.ignoreExecutiveMail('b');
  assert.deepEqual(win.getOwedReplies().seenOwed.map(m => m.id), []);
});

check('Attention Radar is removed from the Executive Command Center', () => {
  assert.doesNotMatch(exec, /ATTENTION RADAR/i);
  assert.doesNotMatch(exec, /ceoRadarList|data-radar-type/);
});
check('command center is one compact header + task control + people mail', () => {
  assert.match(exec, /ceo-deck-head/); assert.match(exec, /ceo-deck-body/);
  assert.match(exec, /ceoTaskControlList/); assert.match(exec, /ceoReceivedMailList/);
  assert.match(exec, /ceoTrackingChip/);
  assert.match(css, /ceo-deck-body\{display:grid/);
});
check('task buttons are coloured: Completed green, Ignore red', () => {
  assert.match(css, /\.ceo-task-complete\{background:var\(--v39-ok\)/);
  assert.match(css, /\.ceo-task-ignore[^{]*\{background:var\(--v39-stop-soft\)/);
});
check('Needs your attention shows a live count of distinct important mails', () => {
  assert.match(html, /id="attentionCount"/);
  assert.match(html, /different important email/);
  assert.match(html, /seenThread/);
  assert.match(html, /is-bumped/);
  assert.match(exec, /renderPriorityEmail/);
});
check('overview grid leaves no empty cell', () => {
  assert.match(css, /priority-mail-panel\{grid-column:1!important;grid-row:1 \/ span 2/);
  assert.match(css, /#dailyNotesPanel\{grid-column:2!important;grid-row:2/);
});
check('Aries keeps reminding about seen-but-unreplied real people until reply or ignore', () => {
  assert.match(wake, /window\.isRealPersonMail/);
  assert.match(wake, /owedBucket/);
  assert.match(wake, /You still need to reply to/);
  assert.match(wake, /You still owe replies to/);
  assert.match(wake, /window\.ariesRemindOwedReplies/);
  assert.match(wake, /window\.isExecutiveMailIgnored\?\.\(key\)/);
});
check('Aries answers "who do I need to reply to" even with conversational AI off', () => {
  assert.match(intel, /isOwedReplyIntent/); assert.match(intel, /answerOwedReplies/);
  assert.match(intel, /taskIntent=isExplicitTaskCommand\(message\)\|\|isReminderIntent\(message\)\|\|isOwedReplyIntent/);
});
check('assets are linked and the service worker cache is V39', () => {
  assert.match(html, /onespace-v39-overview\.css\?v=(39|40)\.0/);
  assert.match(sw, /onespace-v(39-overview-command|40-realtime|41-people)-1/);
  assert.match(sw, /onespace-v39-overview\.css/);
});
check('inline scripts and external scripts parse', () => {
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) if (!/\bsrc=/.test(attrs) && body.trim()) new vm.Script(body);
  for (const f of ['onespace-v19-executive.js', 'aries-v21-wake.js', 'aries-intelligence.js']) new vm.Script(read(f));
});
console.log(`PASS ${checks.length} checks`); checks.forEach(c => console.log(' - ' + c));
