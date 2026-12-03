/* OneSpace V41 — People scan
 *
 * Decides whether a sender is a real person, so the "Unseen from people" list stops showing bots,
 * newsletters, notifications and sales blasts.
 *
 *   1. Auto scan (instant, in the browser): every sender is scored from many signals — address, display
 *      name, domain, headers, body footer, who you have written to, your contacts, reply history.
 *      Result: person / automated / uncertain, with the reasons.
 *   2. AI second opinion (optional): senders that stay uncertain are sent in batches to the
 *      `aries-sender-scan` Edge Function. Only address, display name, up to 3 subjects and yes/no flags
 *      are sent — never the mail body. Verdicts are cached per login.
 *   3. Human scan: the "Scan people" button re-checks the whole mailbox, shows what was found and lets
 *      you overrule any sender with one tap. Your decision always wins and is remembered per login.
 *
 * Uncertain senders are NOT shown in the unseen list; they wait in "Needs your call".
 */
(() => {
  'use strict';
  if (window.OneSpacePeople) return;

  const PERSON_AT = 4, AUTOMATED_AT = -3;
  const AI_MIN_PERSON = 0.75, AI_MIN_AUTOMATED = 0.6, AI_BATCH = 20, AI_RETRY_MS = 30 * 60e3, AI_FAIL_PAUSE_MS = 10 * 60e3;
  const cfgUrl = () => (window.ONESPACE_INTEGRATION_CONFIG || {}).ariesSenderScanUrl || '';
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ------------------------------------------------------------------ per-login storage */
  let uid = 'local', overrides = {}, aiCache = {}, aiTried = {}, aiPausedUntil = 0, aiNote = '', aiBusy = false, aiTimer = null;
  const okey = (u) => `onespacePeopleOverrides:${u}`, akey = (u) => `onespacePeopleAi:${u}`;
  const load = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) || fallback; } catch (_) { return fallback; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* storage may be blocked */ } };
  function setScope(next) {
    const id = String(next || 'local'); if (id === uid && window.__peopleScopeReady) return;
    uid = id; window.__peopleScopeReady = true; overrides = load(okey(uid), {}); aiCache = load(akey(uid), {}); aiTried = {}; memo.clear(); ctxCache = null;
  }
  const changed = () => { memo.clear(); window.dispatchEvent(new CustomEvent('onespace:people-updated')); };

  /* ------------------------------------------------------------------ vocab */
  const ROLE_TOKENS = new Set(('noreply no-reply donotreply do-not-reply mailer mailer-daemon postmaster bounce bounces notification notifications notify alert alerts support help helpdesk care customercare customer service services billing invoice invoices receipt receipts payment payments finance account accounts accounting sales marketing news newsletter newsletters update updates offer offers promo promos promotion promotions deals deal info contact hello hi hey team admin administrator office hr careers career jobs recruit recruitment recruiter press media enquiry enquiries inquiry inquiries feedback survey welcome order orders shipping delivery tracking security privacy legal compliance noc system systems automated auto bot digest reply mail email webmaster abuse subscription subscriptions membership rewards community events webinar learn academy store shop booking bookings reservation reservations ticket tickets confirm confirmation verify verification otp statement statements donotreply-').split(/\s+/));
  const STRONG_ROLE_LAST = new Set(['noreply', 'no-reply', 'support', 'team', 'alerts', 'alert', 'notifications', 'notification', 'newsletter', 'mailer', 'bounce', 'bounces', 'info', 'sales', 'billing', 'marketing', 'hello', 'service', 'services']);
  const AMBIGUOUS_TOKENS = new Set(['jobs', 'care', 'store', 'shop', 'events', 'news', 'learn', 'hi', 'hey', 'order', 'press', 'media']); // real surnames/first names exist: only count as first/only token
  const ORG_WORDS = /\b(inc|ltd|llc|llp|pvt|private|limited|corp|corporation|technologies|technology|solutions|services|systems|group|bank|insurance|india|official|app|labs|studios?|media|digital|consulting|consultancy|global|enterprises|industries|finance|capital|ventures|foundation|university|institute|school|college|hospital|airlines|airways|hotels?|mart|pay|news|times|jobs|careers|academy|network|networks|partners|advisors|associates|support|team|customer|care|service|alerts?|notifications?|newsletter|marketing|sales|billing|invoice|security|rewards?|community|orders?|delivery|shipping|subscription|webinar|digest|updates?|noreply|no-reply|automated|admin|helpdesk|recruitment)\b/i;
  const RELAY_NAME = /\b(via|from|at)\b|[|@•:]|\s[-–—]\s/i;
  const BULK_DOMAIN = /(^|\.)(amazonses\.com|sendgrid\.(net|com)|mailchimp\.com|mcsv\.net|mcdlv\.net|rsgsv\.net|mailgun\.(org|net)|constantcontact\.com|hubspot(email)?\.com|hs-send\.com|marketo\.(com|net)|mktomail\.com|klaviyo\.com|klaviyomail\.com|sparkpostmail\.com|mandrillapp\.com|substack\.com|beehiiv\.com|convertkit(-mail)?\.com|campaign-archive\.com|exacttarget\.com|sfmc-content\.com|braze\.com|customeriomail\.com|customer\.io|intercom-mail\.com|zendesk\.com|freshdesk\.com|freshservice\.com|helpscoutemail\.com|mailerlite\.com|sendinblue\.com|brevo\.com|postmarkapp\.com|mailjet\.com|mtasv\.net|createsend\.com|cmail\d*\.com|e-mail\.[a-z.]+)$/i;
  const PLATFORM_DOMAIN = /(^|\.)(linkedin\.com|facebookmail\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|quora\.com|pinterest\.com|redditmail\.com|medium\.com|github\.com|gitlab\.com|atlassian\.(net|com)|slack\.com|notion\.so|zoom\.us|calendly\.com|canva\.com|figma\.com|dropbox\.com|paypal\.com|amazon\.(com|in)|flipkart\.com|swiggy\.in|zomato\.com|google\.com|youtube\.com|microsoft\.com|apple\.com|naukri\.com|indeed\.com|glassdoor\.com|udemy\.com|coursera\.org)$/i;
  const BULK_SUBDOMAIN = /^(mail|email|e|em|news|newsletter|info|updates?|notify|notifications?|bounce|bounces|send|mg|mta|smtp|marketing|promo|offers?|campaign|m|click|go|link|t|r|mailer|alerts?)\./i;
  const PUBLIC_MAIL = /(^|\.)(gmail|googlemail|outlook|hotmail|live|yahoo|ymail|rediffmail|icloud|me|proton|protonmail|aol|zoho)\.[a-z.]+$/i;
  const HARD_SUBJECT = /\b(otp|one[- ]time (password|passcode|code)|verification code|security code|login code|sign[- ]in code|password reset|reset your password|unsubscribe)\b/i;
  const MARKETING_SUBJECT = /(\b(offers?|sale|discounts?|deals?|newsletter|digest|webinar|roundup|statement|invoice|receipt|e-?bill|your (order|account|booking|ticket|subscription)|order (confirm|shipped|delivered|#)|ticket #|welcome to|confirm your|verify your|last chance|don'?t miss|exclusive|free trial|new (arrivals?|features?)|just for you|flash)\b|% off|₹\s?\d+ off)/i;
  const FOOTER_STRONG = /(unsubscribe|view (this email )?in (your )?browser|manage (your )?(email )?(preferences|subscription)|you are receiving this (email|message)|you received this (email|message) because|this is an automated|sent by an automated|please do not reply|do not reply to this)/i;
  const FOOTER_WEAK = /(privacy policy|all rights reserved|©|terms (of|&) (use|service)|update your preferences)/gi;
  const HONORIFIC = /^(dr|mr|mrs|ms|miss|prof|shri|smt|sri|er|ca|adv)\.?\s+/i;

  /* ------------------------------------------------------------------ helpers */
  const addrOf = (m) => String(m?.email || m?.sender_email || '').trim().toLowerCase();
  const isOutgoing = (m) => !!m?.outbound || ['sent', 'draft', 'drafts', 'spam', 'trash'].includes(String(m?.folder || '').toLowerCase()) || !!m?.trashed;
  const isSent = (m) => !!m?.outbound || String(m?.folder || '').toLowerCase() === 'sent';
  const threadOf = (m) => String(m?.threadId || m?.thread_id || '');
  const timeOf = (m) => Number(m?.ts) || Date.parse(m?.receivedAt || m?.received_at || m?.date || '') || 0;
  const addrsIn = (s) => String(s || '').toLowerCase().split(/[,;]/).map((a) => a.replace(/.*<|>.*/g, '').trim()).filter(Boolean);
  const headerValue = (m, wanted) => {
    const h = m?.messageHeaders || m?.headers || {};
    if (Array.isArray(h)) { const hit = h.find((x) => String(x?.name || '').toLowerCase() === wanted); return hit ? String(hit.value ?? '') : ''; }
    const key = Object.keys(h).find((k) => k.toLowerCase() === wanted); return key ? String(h[key] ?? '') : '';
  };
  const rowsDefault = () => (typeof emails !== 'undefined' && Array.isArray(emails) ? emails : []);

  /* ------------------------------------------------------------------ mailbox context (cached) */
  let ctxCache = null; const memo = new Map();
  function context(rows) {
    if (ctxCache && ctxCache.rows === rows && ctxCache.len === rows.length) return ctxCache;
    const sentTo = new Set(), sentThreads = new Set(), counts = new Map(), self = new Set(), contactSet = new Set();
    try { (typeof accounts !== 'undefined' ? accounts : []).forEach((a) => a?.email && self.add(String(a.email).toLowerCase())); } catch (_) { /* no accounts yet */ }
    try { (typeof contacts !== 'undefined' ? contacts : []).forEach((c) => { const e = String(Array.isArray(c) ? c[1] : c?.email || '').toLowerCase(); const src = String(Array.isArray(c) ? c[3] : c?.source || ''); if (e && !/mail|gmail|aries|auto|infer|suggest/i.test(src)) contactSet.add(e); }); } catch (_) { /* no contacts yet */ }
    for (const m of rows) {
      if (isSent(m)) { addrsIn(m.to).concat(addrsIn(m.cc)).forEach((a) => sentTo.add(a)); const t = threadOf(m); if (t) sentThreads.add(t); continue; }
      if (isOutgoing(m)) continue;
      const a = addrOf(m); if (!a) continue;
      const c = counts.get(a) || { n: 0, unseen: 0 }; c.n++; if (m.unread || m.is_read === false) c.unseen++; counts.set(a, c);
    }
    ctxCache = { rows, len: rows.length, sentTo, sentThreads, counts, self, contactSet };
    return ctxCache;
  }

  /* ------------------------------------------------------------------ scoring */
  function nameInfo(raw, domainLabel, local) {
    const stripped = String(raw || '').replace(/["']/g, '').trim();
    const name = stripped;
    const base = name.replace(/\([^)]*\)/g, ' ').replace(HONORIFIC, '').replace(/\s+/g, ' ').trim();   // "Amit Verma (Acme Corp)" -> "Amit Verma"
    const tokens = base.split(/\s+/).filter(Boolean);
    const personTokens = tokens.length >= 1 && tokens.length <= 4 && tokens.every((t) => /^[\p{L}][\p{L}.'-]*$/u.test(t)) && !tokens.some((t) => t.length >= 4 && t === t.toUpperCase() && /[A-Z]{4}/.test(t));
    return { name, base, tokens, personTokens };
  }
  function scoreMail(mail, rows) {
    const c = context(rows), reasons = []; let score = 0, hard = '';
    const add = (n, why) => { score += n; reasons.push([n, why]); };
    const address = addrOf(mail);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { score: -10, hard: 'No valid sender address', reasons: [[-10, 'No valid sender address']] };
    const [local, domain] = address.split('@');
    const localClean = local.replace(/\+.*$/, '');
    const ltokens = localClean.split(/[._-]+/).filter(Boolean);
    const label = domain.split('.').slice(-2, -1)[0] || '';
    const { name, base, tokens, personTokens } = nameInfo(mail.name || mail.sender_name, label, local);
    const nameIsAddress = !name || name.toLowerCase() === address;

    /* hard stops */
    const h = (k) => headerValue(mail, k);
    if (h('list-unsubscribe') || h('list-id') || /\b(bulk|list|junk)\b/i.test(h('precedence'))) hard = 'Mailing-list headers';
    else if (h('auto-submitted') && !/^no$/i.test(h('auto-submitted').trim())) hard = 'Automatic message (header)';
    else if (h('x-auto-response-suppress') || h('feedback-id')) hard = 'Bulk-mail headers';
    else if (/(promo|social|update|forum|purchase|spam)/i.test(String(mail.category || '')) || /CATEGORY_(PROMOTIONS|SOCIAL|UPDATES|FORUMS)/i.test(String(mail.category || ''))) hard = 'Gmail filed it as promotions/updates';
    else if (/(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster)/i.test(address)) hard = 'No-reply address';
    else if (HARD_SUBJECT.test(String(mail.subject || ''))) hard = 'Code / reset / unsubscribe mail';
    if (hard) return { score: -10, hard, reasons: [[-10, hard]] };

    /* who you are to each other */
    if (c.sentTo.has(address)) add(5, 'You have written to this address');
    if (c.contactSet.has(address)) add(4, 'In your contacts');
    const t = threadOf(mail); if (t && c.sentThreads.has(t)) add(4, 'You replied in this conversation');
    if (/^\s*(re|fwd?|fw)\s*:/i.test(String(mail.subject || ''))) add(1, 'Reply/forward thread');
    const hist = c.counts.get(address);
    if (hist && hist.n >= 8 && !c.sentTo.has(address)) add(hist.n >= 25 ? -4 : -3, `${hist.n} mails from it and you never wrote back`);

    /* address */
    const roleFirst = ltokens[0] && ROLE_TOKENS.has(ltokens[0]) && !(AMBIGUOUS_TOKENS.has(ltokens[0]) && ltokens.length > 1);
    const roleLast = ltokens.length > 1 && STRONG_ROLE_LAST.has(ltokens[ltokens.length - 1]);
    if (roleFirst || roleLast || ROLE_TOKENS.has(localClean)) add(-6, 'Role/system mailbox address');
    if (/\d{5,}/.test(local) || local.length > 32 || /=|bounce|mailer|campaign|[a-f0-9]{16,}/i.test(local)) add(-6, 'Machine-generated address');
    const base4 = ltokens.map((x) => x.replace(/\d{1,4}$/, '')).filter(Boolean);
    const localPersonal = base4.length >= 1 && base4.length <= 3 && base4.every((x) => /^[a-z]{1,}$/i.test(x)) && localClean.length <= 24 && !roleFirst && !roleLast;
    if (localPersonal) add(2, 'Personal-looking address');

    /* domain */
    if (BULK_DOMAIN.test(domain)) add(-7, 'Bulk-mail platform domain');
    else if (PLATFORM_DOMAIN.test(domain) && !PUBLIC_MAIL.test(domain)) add(-4, 'Platform / company notification domain');
    if (BULK_SUBDOMAIN.test(domain)) add(-4, 'Mailing sub-domain');
    if (PUBLIC_MAIL.test(domain)) add(2, 'Personal mail provider');

    /* display name */
    let matches = false;
    if (!nameIsAddress) {
      const lower = tokens.map((x) => x.toLowerCase().replace(/[.']/g, ''));
      matches = lower.some((x) => x.length >= 2 && (base4.includes(x) || base4.some((b) => b.length >= 3 && (b.startsWith(x) || x.startsWith(b))))) ||
        (lower.length >= 2 && base4.some((b) => b === lower[0][0] + lower[lower.length - 1]));
      if (RELAY_NAME.test(name)) add(-4, 'Name looks relayed ("via", "from", "|")');
      else if (ORG_WORDS.test(base) || /\d/.test(base) || !personTokens) add(-4, 'Name looks like a company or service');
      else {
        add(tokens.length === 1 ? 1 : 2, 'Name looks like a person');
        if (matches) add(3, 'Name matches the address');
      }
      const brand = tokens.some((x) => label && x.toLowerCase() === label.toLowerCase());
      if (brand && !(personTokens && tokens.length >= 2 && matches)) add(-3, 'Name is the sender\'s own brand');
    }

    /* content */
    const subject = String(mail.subject || '');
    if (MARKETING_SUBJECT.test(subject)) add(-3, 'Promotional / transactional subject');
    const bodyText = String(mail.body || mail.body_text || '').slice(0, 8000), snippet = String(mail.snippet || ''), html = String(mail.bodyHtml || mail.body_html || '').slice(0, 80000);
    const probe = `${snippet}\n${bodyText}`;
    if (FOOTER_STRONG.test(probe) || /unsubscribe/i.test(html)) add(-9, 'Bulk-mail footer (unsubscribe / view in browser)');
    else { const weak = (probe.match(FOOTER_WEAK) || []).length; if (weak >= 2) add(-3, 'Corporate footer'); }
    if (html && ((html.match(/<table/gi) || []).length >= 6 || (html.match(/<img/gi) || []).length >= 5)) add(-2, 'Designed newsletter layout');
    const toList = addrsIn(mail.to);
    if (toList.length > 3) add(-2, 'Sent to many recipients');
    if (/undisclosed/i.test(String(mail.to || ''))) add(-3, 'Hidden recipients');
    if (toList.length === 1 && c.self.has(toList[0]) && !addrsIn(mail.cc).length) add(1, 'Written only to you');
    return { score, hard: '', reasons };
  }

  /* ------------------------------------------------------------------ verdicts */
  function topReasons(reasons) { return [...reasons].sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).slice(0, 3).map((r) => r[1]); }
  function classify(mail, rowsArg) {
    const rows = rowsArg || rowsDefault();
    const address = addrOf(mail);
    const memoKey = (mail?.id ?? address) + '|' + rows.length;
    if (mail?.id != null && memo.has(memoKey)) return memo.get(memoKey);
    let out;
    if (!mail || isOutgoing(mail)) out = { verdict: 'automated', score: -10, reasons: ['Outgoing / not a received message'], source: 'rules' };
    else if (overrides[address]) out = { verdict: overrides[address], score: overrides[address] === 'person' ? 10 : -10, reasons: ['Your decision'], source: 'you' };
    else {
      const r = scoreMail(mail, rows);
      if (r.hard) out = { verdict: 'automated', score: r.score, reasons: [r.hard], source: 'rules' };
      else {
        let verdict = r.score >= PERSON_AT ? 'person' : r.score <= AUTOMATED_AT ? 'automated' : 'uncertain', source = 'rules', reasons = topReasons(r.reasons);
        const ai = aiCache[address];
        if (verdict === 'uncertain' && ai && (ai.kind === 'person' ? ai.confidence >= AI_MIN_PERSON : ai.kind === 'automated' ? ai.confidence >= AI_MIN_AUTOMATED : false)) {
          verdict = ai.kind; source = 'ai'; reasons = [`AI: ${ai.reason || 'second opinion'}`, ...reasons].slice(0, 3);
        }
        out = { verdict, score: r.score, reasons, source };
      }
    }
    if (mail?.id != null) memo.set(memoKey, out);
    return out;
  }
  const isPerson = (mail, rows) => classify(mail, rows).verdict === 'person';

  /* ------------------------------------------------------------------ sender table (used by scan + review chip) */
  function senderTable(rows = rowsDefault()) {
    const by = new Map();
    for (const m of rows) {
      if (isOutgoing(m)) continue;
      const f = String(m.folder || 'inbox').toLowerCase(); if (['spam', 'trash', 'draft', 'drafts', 'sent'].includes(f)) continue;
      const a = addrOf(m); if (!a) continue;
      let s = by.get(a); if (!s) { s = { address: a, name: '', count: 0, unseen: 0, latest: null, subjects: [] }; by.set(a, s); }
      s.count++; if (m.unread || m.is_read === false) s.unseen++;
      if (!s.latest || timeOf(m) > timeOf(s.latest)) { s.latest = m; s.name = m.name || m.sender_name || s.name; }
      if (s.subjects.length < 3 && m.subject && !s.subjects.includes(m.subject)) s.subjects.push(String(m.subject).slice(0, 100));
    }
    const out = [];
    for (const s of by.values()) { const v = classify(s.latest, rows); out.push({ ...s, verdict: v.verdict, score: v.score, reasons: v.reasons, source: v.source }); }
    return out.sort((a, b) => b.unseen - a.unseen || timeOf(b.latest) - timeOf(a.latest));
  }
  const needsReview = (rows) => senderTable(rows).filter((s) => s.verdict === 'uncertain' && s.unseen > 0);

  /* ------------------------------------------------------------------ AI second opinion */
  const aiAvailable = () => !!cfgUrl() && Date.now() >= aiPausedUntil;
  async function askAi(senders) {
    const client = window.onespaceAuthClient; if (!client || !cfgUrl()) throw new Error('not-configured');
    const { data, error } = await client.auth.getSession(); if (error) throw error;
    const token = data?.session?.access_token; if (!token) throw new Error('Sign in first.');
    const payload = senders.map((s) => ({
      address: s.address, name: String(s.name || '').slice(0, 80), subjects: s.subjects.slice(0, 3),
      flags: { messages: s.count, youWroteToThem: context(rowsDefault()).sentTo.has(s.address), inContacts: context(rowsDefault()).contactSet.has(s.address), unsubscribeFooter: FOOTER_STRONG.test(`${s.latest?.snippet || ''}\n${String(s.latest?.body || '').slice(0, 4000)}`), localScore: s.score }
    }));
    const res = await fetch(cfgUrl(), { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: window.ONESPACE_AUTH_CONFIG?.supabaseAnonKey || '', 'Content-Type': 'application/json' }, body: JSON.stringify({ senders: payload }) });
    const body = await res.json().catch(() => ({}));
    if (res.status === 404) throw new Error('aries-sender-scan is not deployed');
    if (!res.ok) throw new Error(body.error || `AI scan failed (${res.status})`);
    return Array.isArray(body.results) ? body.results : [];
  }
  async function aiScan(senders) {
    if (!aiAvailable() || !senders.length) return 0;
    const fresh = senders.filter((s) => !(aiCache[s.address] && aiCache[s.address].kind !== 'unsure' && Date.now() - (aiCache[s.address].at || 0) < 14 * 864e5) && !(aiTried[s.address] && Date.now() - aiTried[s.address] < AI_RETRY_MS));
    if (!fresh.length) return 0;
    aiBusy = true; let got = 0;
    try {
      for (let i = 0; i < fresh.length; i += AI_BATCH) {
        const batch = fresh.slice(i, i + AI_BATCH); batch.forEach((s) => (aiTried[s.address] = Date.now()));
        const results = await askAi(batch);
        results.forEach((r) => {
          const a = String(r?.address || '').toLowerCase(); if (!batch.some((s) => s.address === a)) return;
          const kind = ['person', 'automated'].includes(r.kind) ? r.kind : 'unsure';
          aiCache[a] = { kind, confidence: Math.max(0, Math.min(1, Number(r.confidence) || 0)), reason: String(r.reason || '').slice(0, 120), at: Date.now() }; got++;
        });
      }
      aiNote = ''; save(akey(uid), aiCache); changed();
    } catch (e) {
      const msg = String(e?.message || e);
      aiNote = msg === 'not-configured' ? '' : msg; aiPausedUntil = Date.now() + AI_FAIL_PAUSE_MS; if (msg !== 'not-configured') console.warn('OneSpace sender scan:', msg);
    } finally { aiBusy = false; }
    return got;
  }
  function autoAiSoon() {   // background: only senders with unseen mail that rules could not decide
    if (!cfgUrl() || aiBusy) return; clearTimeout(aiTimer);
    aiTimer = setTimeout(() => { const list = needsReview(rowsDefault()).slice(0, 60); if (list.length) aiScan(list); }, 4000);
  }

  /* ------------------------------------------------------------------ human scan */
  async function scan({ useAi = true } = {}) {
    const rows = rowsDefault(); ctxCache = null; memo.clear();
    let table = senderTable(rows);
    let aiGot = 0;
    if (useAi && cfgUrl()) { aiPausedUntil = 0; aiTried = {}; aiGot = await aiScan(table.filter((s) => s.verdict === 'uncertain').slice(0, 80)); table = senderTable(rows); }
    const messages = rows.filter((m) => !isOutgoing(m)).length;
    const pick = (v) => table.filter((s) => s.verdict === v);
    const result = { at: Date.now(), messages, senders: table.length, people: pick('person'), automated: pick('automated'), uncertain: pick('uncertain'), unseenPeople: pick('person').reduce((n, s) => n + s.unseen, 0), aiUsed: aiGot, aiNote: cfgUrl() ? aiNote : 'AI second opinion is not set up (deploy aries-sender-scan).' };
    window.dispatchEvent(new CustomEvent('onespace:people-updated'));
    return result;
  }
  function setOverride(address, verdict) {
    const a = String(address || '').toLowerCase(); if (!a) return;
    if (verdict === 'person' || verdict === 'automated') overrides[a] = verdict; else delete overrides[a];
    save(okey(uid), overrides); changed();
  }

  /* ------------------------------------------------------------------ panel */
  let panel = null, tab = 'uncertain', lastScan = null, shown = {};
  const initials = (s) => String(s.name || s.address).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || '?';
  function closePanel() { if (!panel) return; panel.remove(); panel = null; document.removeEventListener('keydown', onKey, true); }
  const onKey = (e) => { if (e.key === 'Escape') closePanel(); };
  function paintPanel() {
    if (!panel || !lastScan) return;
    const s = lastScan, tabs = [['uncertain', 'Needs your call', s.uncertain], ['people', 'People', s.people], ['automated', 'Automated', s.automated]];
    const list = (tab === 'uncertain' ? s.uncertain : tab === 'people' ? s.people : s.automated), cap = shown[tab] || 40;
    const btn = (row, kind, label, cls) => `<button type="button" class="osp-btn ${cls || ''}" data-osp-set="${esc(row.address)}" data-osp-kind="${kind}">${label}</button>`;
    panel.querySelector('.osp-body').innerHTML = `
      <p class="osp-sum"><b>${s.senders}</b> senders from <b>${s.messages}</b> received messages · <b>${s.people.length}</b> people · <b>${s.automated.length}</b> automated · <b>${s.uncertain.length}</b> need your call · <b>${s.unseenPeople}</b> unseen from people</p>
      <p class="osp-ai">${s.aiNote ? 'AI second opinion: ' + esc(s.aiNote) : s.aiUsed ? `AI second opinion checked ${s.aiUsed} sender${s.aiUsed === 1 ? '' : 's'}.` : cfgUrl() ? 'AI second opinion is on for senders the rules cannot decide.' : 'AI second opinion is off (aries-sender-scan not set up) — rules only.'}</p>
      <div class="osp-tabs" role="tablist">${tabs.map(([k, l, a]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'is-on' : ''}" data-osp-tab="${k}">${l} <i>${a.length}</i></button>`).join('')}</div>
      <div class="osp-list">${list.length ? list.slice(0, cap).map((r) => `
        <article class="osp-row"><span class="osp-av" aria-hidden="true">${esc(initials(r))}</span>
          <div class="osp-copy"><strong>${esc(r.name || r.address)}</strong><small>${esc(r.address)} · ${r.count} mail${r.count === 1 ? '' : 's'}${r.unseen ? ` · <b>${r.unseen} unseen</b>` : ''}</small>
          <span>${esc(r.latest?.subject || '(no subject)')}</span><em>${esc(r.source === 'you' ? 'Your decision' : r.reasons.join(' · '))}</em></div>
          <div class="osp-act">${tab !== 'people' ? btn(r, 'person', 'Person', 'ok') : ''}${tab !== 'automated' ? btn(r, 'automated', 'Not a person', '') : ''}${r.source === 'you' ? btn(r, 'reset', 'Undo', 'ghost') : ''}</div></article>`).join('') + (list.length > cap ? `<button type="button" class="osp-more" data-osp-more="${tab}">Show ${Math.min(40, list.length - cap)} more of ${list.length - cap}</button>` : '') : `<div class="osp-empty">${tab === 'uncertain' ? 'Nothing is waiting for your decision.' : 'No senders here.'}</div>`}</div>`;
    panel.querySelector('.osp-when').textContent = 'Scanned ' + new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  async function openPanel() {
    closePanel();
    panel = document.createElement('div'); panel.className = 'osp-overlay'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'People scan');
    panel.innerHTML = `<div class="osp-sheet"><header><div><span class="osp-kick">PEOPLE SCAN</span><strong>Who is a real person?</strong><small class="osp-when"></small></div><div class="osp-head-act"><button type="button" class="osp-btn" data-osp-rescan>Scan again</button><button type="button" class="osp-x" data-osp-close aria-label="Close">✕</button></div></header><div class="osp-body"><p class="osp-sum">Scanning your mailbox…</p></div></div>`;
    document.body.appendChild(panel); document.addEventListener('keydown', onKey, true);
    panel.addEventListener('click', async (e) => {
      if (e.target === panel || e.target.closest('[data-osp-close]')) return closePanel();
      const set = e.target.closest('[data-osp-set]'); if (set) { setOverride(set.dataset.ospSet, set.dataset.ospKind === 'reset' ? null : set.dataset.ospKind); lastScan = await scan({ useAi: false }); return paintPanel(); }
      const t = e.target.closest('[data-osp-tab]'); if (t) { tab = t.dataset.ospTab; return paintPanel(); }
      const more = e.target.closest('[data-osp-more]'); if (more) { shown[more.dataset.ospMore] = (shown[more.dataset.ospMore] || 40) + 40; return paintPanel(); }
      if (e.target.closest('[data-osp-rescan]')) { panel.querySelector('.osp-body').innerHTML = '<p class="osp-sum">Scanning your mailbox…</p>'; lastScan = await scan({ useAi: true }); paintPanel(); }
    });
    lastScan = await scan({ useAi: true });
    tab = lastScan.uncertain.length ? 'uncertain' : 'people'; shown = {}; paintPanel();
  }

  /* ------------------------------------------------------------------ wiring */
  window.addEventListener('onespace:data-loaded', (e) => { setScope(e.detail?.userId); ctxCache = null; memo.clear(); autoAiSoon(); });
  window.addEventListener('onespace:authenticated', (e) => setScope(e.detail?.user?.id || window.onespaceActiveUserId));
  window.addEventListener('onespace:signed-out', () => { closePanel(); setScope('local'); });
  if (window.onespaceActiveUserId) setScope(window.onespaceActiveUserId); else setScope('local');

  window.OneSpacePeople = { classify, isPerson, scan, senderTable, needsReview, setOverride, openPanel, closePanel, aiAvailable: () => !!cfgUrl(), overrides: () => ({ ...overrides }), thresholds: { PERSON_AT, AUTOMATED_AT } };
})();
