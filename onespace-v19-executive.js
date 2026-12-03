/* OneSpace V19 Executive Layer
 * Premium CEO overview, multi-Google-account controls, Boss addressing,
 * inbox wake notifications and theme picker.
 * Browser notifications run while the OneSpace page/browser is alive.
 */
(() => {
  'use strict';
  if (window.__onespaceV19Loaded) return;
  window.__onespaceV19Loaded = true;
  const $ = (id) => document.getElementById(id);
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const snapshot = () => {
    try { return window.getOneSpaceSnapshot?.() || {tasks:[],emails:[],events:[],accounts:[]}; }
    catch (_) { return {tasks:[],emails:[],events:[],accounts:[]}; }
  };
  const dateOf = (t) => {
    const raw = t?.dueAt || t?.due_at || ( /^\d{4}-\d{2}-\d{2}$/.test(String(t?.due||'')) ? t.due+'T23:59:00' : null );
    if (!raw) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const isDone = (t) => !!(t?.done || t?.status === 'completed');
  const isIgnoredTask = (t) => !!t?.ignored || /^Ignored:\s*(?:true|yes|1)\s*$/mi.test(String(t?.description||''));
  const isAriesTask = (t) => !!(t?.ariesAdded || String(t?.source||'').toLowerCase()==='aries-mail' || /^Created from email:/i.test(String(t?.description||'')));
  let activeUserId = 'local', ignoredMailIds = new Set(), ceoTaskFilter = 'all';
  const ignoredMailStorageKey = (uid) => `onespaceExecIgnoredMail:${uid || 'local'}`;
  function loadIgnoredMail(uid) {
    activeUserId = String(uid || 'local');
    try { ignoredMailIds = new Set(JSON.parse(localStorage.getItem(ignoredMailStorageKey(activeUserId)) || '[]').map(String)); }
    catch (_) { ignoredMailIds = new Set(); }
  }
  function persistIgnoredMail() {
    try { localStorage.setItem(ignoredMailStorageKey(activeUserId), JSON.stringify([...ignoredMailIds].slice(-2000))); } catch (_) {}
  }
  function mailKey(m) { return String(m?.id || m?.providerMessageId || m?.messageId || ''); }
  function isOutgoingMail(m) { return !!m?.outbound || ['sent','draft','drafts','spam','trash'].includes(String(m?.folder||'').toLowerCase()); }
  function isSentMail(m) { return !!m?.outbound || String(m?.folder||'').toLowerCase() === 'sent'; }
  function mailTime(m) { return Number(m?.ts) || Date.parse(m?.receivedAt || m?.received_at || m?.date || '') || 0; }
  function hasReply(mail, rows) {
    const thread = String(mail?.threadId || mail?.thread_id || '');
    if (!thread) return false;
    return rows.some(other => isSentMail(other) && String(other?.threadId || other?.thread_id || '') === thread &&
      (!mail.accountId || !other.accountId || String(mail.accountId) === String(other.accountId)) &&
      (!mailTime(mail) || !mailTime(other) || mailTime(other) >= mailTime(mail)));
  }
  /* ---- Real-person detector: friends, colleagues, clients -- never bots, newsletters or notifications ---- */
  const ROLE_LOCAL = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|noreply|mailer([-_.]?daemon)?|postmaster|bounces?|notifications?|notify|alerts?|support|help|helpdesk|billing|invoices?|receipts?|payments?|finance|accounts?|sales|marketing|news|newsletters?|updates?|offers?|promo(tion)?s?|deals?|info|contact|hello|hi|office|team|admin|administrator|security|service|services|customer|care|orders?|shipping|delivery|careers?|jobs?|hr|people|press|media|community|digest|webmaster|enquir(y|ies)|feedback|reply|mail|email|messages?|system|bot|automated|auto|booking|reservations?|tickets?|events?|welcome|subscriptions?|member(s|ship)?|rewards?|store|shop|learn|academy|training)([+._-].*)?$/i;
  const ROLE_NAME = /\b(no.?reply|notifications?|alerts?|support|help ?desk|billing|invoice|customer (care|service)|security|newsletter|marketing|team|automated|noreply|updates?|digest|community|rewards?|admin|careers|recruitment|orders?|shipping|delivery|bank|insurance|webinar|subscription)\b/i;
  const ORG_NAME = /\b(inc|ltd|llc|llp|pvt|private limited|limited|corp|corporation|technologies|solutions|services|systems|group|bank|india|official|app)\b\.?$/i;
  const BULK_DOMAIN = /(^|\.)(amazonses\.com|sendgrid\.(net|com)|mailchimp\.com|mcsv\.net|mcdlv\.net|mailgun\.(org|net)|constantcontact\.com|hubspot(email)?\.com|marketo\.(com|net)|klaviyo\.com|sparkpostmail\.com|mandrillapp\.com|substack\.com|beehiiv\.com|convertkit(-mail)?\.com|campaign-archive\.com|rsgsv\.net|salesforce\.com|exacttarget\.com|facebookmail\.com|linkedin\.com|twitter\.com|x\.com|instagram\.com|youtube\.com|pinterest\.com|quora\.com|medium\.com|github\.com|gitlab\.com|slack\.com|zoom\.us|notion\.so|canva\.com|figma\.com|dropbox\.com|paypal\.com|stripe\.com|razorpay\.com|paytm\.com|phonepe\.com|swiggy\.in|zomato\.com|flipkart\.com|amazon\.(com|in)|uber\.com|olacabs\.com|airbnb\.com|booking\.com|makemytrip\.com|irctc\.co\.in|accounts\.google\.com|google\.com|apple\.com|microsoft\.com|microsoftonline\.com|naukri\.com|indeed\.com|glassdoor\.com|coursera\.org|udemy\.com)$/i;
  const BULK_SUBDOMAIN = /^(mail|email|e|em|news|newsletter|info|updates?|notify|notifications?|bounce|bounces|send|mg|mta|smtp|marketing|promo|offers?|campaign|m|click|go|link|t|r)\./i;
  const BULK_CATEGORY = /(promo|social|update|forum|purchase|spam|CATEGORY_)/i;
  const AUTO_SUBJECT = /\b(otp|one[- ]time (password|passcode|code)|verification code|security code|login code|password reset|reset your password|your (order|receipt|invoice|statement|bill)|order (confirm|shipped|delivered)|unsubscribe|newsletter|webinar|% off|sale ends|limited[- ]time offer)\b/i;
  const publicMail = /(^|\.)(gmail|googlemail|outlook|hotmail|live|yahoo|ymail|rediffmail|icloud|me|proton|protonmail|aol|zoho)\.[a-z.]+$/i;
  const headerValue = (mail, wanted) => {
    const h = mail?.messageHeaders || mail?.headers || {};
    if (Array.isArray(h)) { const hit = h.find(x => String(x?.name||'').toLowerCase() === wanted); return hit ? String(hit.value ?? '') : ''; }
    const key = Object.keys(h).find(k => k.toLowerCase() === wanted);
    return key ? String(h[key] ?? '') : '';
  };
  const hasHeader = (mail, wanted) => !!headerValue(mail, wanted);
  const sentToSet = (rows) => {
    const set = new Set();
    (rows || []).forEach(m => { if (isSentMail(m)) String(m.to || '').toLowerCase().split(/[,;]/).forEach(a => { const e = a.replace(/.*<|>.*/g, '').trim(); if (e) set.add(e); }); });
    return set;
  };
  function isRealPerson(mail, rows) {
    // V41: the People scan (scored signals + AI second opinion + your own decisions) decides when loaded.
    if (window.OneSpacePeople) return window.OneSpacePeople.isPerson(mail, rows);
    if (!mail || isOutgoingMail(mail)) return false;
    const address = String(mail.email || mail.sender_email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return false;
    const [local, domain] = address.split('@');
    const name = String(mail.name || mail.sender_name || '').replace(/["']/g, '').trim();
    const cleanName = name.toLowerCase() === address ? '' : name;
    // 1. Bulk / automated signals always win, even over "known contact".
    if (hasHeader(mail, 'list-unsubscribe') || hasHeader(mail, 'list-id') || /\b(bulk|list|junk)\b/i.test(headerValue(mail, 'precedence'))) return false;
    const auto = headerValue(mail, 'auto-submitted'); if (auto && !/^no$/i.test(auto.trim())) return false;
    if (hasHeader(mail, 'x-auto-response-suppress') || hasHeader(mail, 'feedback-id')) return false;
    if (BULK_CATEGORY.test(String(mail.category || ''))) return false;
    if (/(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster)/i.test(address)) return false;
    if (AUTO_SUBJECT.test(`${mail.subject || ''}`) || /\bunsubscribe\b/i.test(`${mail.snippet || ''}`)) return false;
    // 2. Someone you have already written to is a real person.
    const known = sentToSet(rows);
    if (known.has(address)) return true;
    // 3. Sender looks like a role mailbox, a company or a bulk-mail platform.
    if (ROLE_LOCAL.test(local) || (cleanName && ROLE_NAME.test(cleanName))) return false;
    if (BULK_DOMAIN.test(domain) || BULK_SUBDOMAIN.test(domain)) return false;
    if (/\d{5,}/.test(local) || local.length > 32 || /[=]{1}|bounce|mailer|campaign|[a-f0-9]{16,}/i.test(local)) return false;
    if (cleanName && ORG_NAME.test(cleanName)) return false;
    // 4. Personal addresses on public providers, or person-like names on any domain.
    if (publicMail.test(domain)) return true;
    const personalName = !!cleanName && /^[\p{L}][\p{L}.'-]+(\s+[\p{L}][\p{L}.'-]+){0,3}$/u.test(cleanName) && cleanName.split(/\s+/).length <= 4;
    const personalLocal = /^[a-z]{2,}([._-][a-z]{1,})?$/i.test(local);
    return personalName && personalLocal;
  }
  window.isRealPersonMail = (mail) => isRealPerson(mail, window.OneSpacePeople ? undefined : snapshot().emails);
  const isPersonMail = (mail, rows) => isRealPerson(mail, rows || snapshot().emails);
  const isUnseen = (m) => !!(m?.unread || m?.is_read === false);
  const MAIL_WINDOW_MS = 21 * 24 * 3600 * 1000;
  /* Replies owed to real people. unseen = shows in Command Center; seenOwed = removed from the list but Aries keeps reminding. */
  function owedReplies(data) {
    const rows = data?.emails || [];
    const base = rows.filter(m => !isOutgoingMail(m) && !m.trashed && !m.archived &&
      !['trash','spam','archive','sent','draft','drafts'].includes(String(m.folder||'inbox').toLowerCase()) &&
      !ignoredMailIds.has(mailKey(m)) && isPersonMail(m, rows) && !hasReply(m, rows));
    const byTime = (a, b) => mailTime(b) - mailTime(a);
    // Unseen mail from people stays until you mark it: read it, reply, press Seen or Ignore - however old it is.
    // Only the "seen but not replied" tracking keeps its 21-day window.
    return { unseen: base.filter(isUnseen).sort(byTime), seenOwed: base.filter(m => !isUnseen(m) && (!mailTime(m) || Date.now() - mailTime(m) <= MAIL_WINDOW_MS)).sort(byTime) };
  }
  window.getOwedReplies = () => owedReplies(snapshot());
  const weight = (t) => ({urgent:4,high:3,normal:2,low:1}[String(t?.priority||'normal').toLowerCase()] || 2);
  const ensureBoss = (value) => {
    let text = String(value ?? '').trim();
    if (!text) return 'Boss, I’m ready.';
    if (/^(boss\b|boss[,!:—-])/i.test(text)) return text;
    text = text.replace(/^(hello|hi|hey)\s+(there|again)\b[,!.\s]*/i, '$1 Boss, ');
    return `Boss, ${text}`;
  };

  // Aries must address the account owner as Boss in visible and spoken assistant replies.
  if (typeof window.appendChat === 'function' && !window.appendChat.__v19Boss) {
    const original = window.appendChat;
    const wrapped = function(message, kind='assistant') {
      return original.call(this, kind === 'user' ? message : ensureBoss(message), kind);
    };
    wrapped.__v19Boss = true;
    window.appendChat = wrapped;
  }
  if (typeof window.speakText === 'function' && !window.speakText.__v19Boss) {
    const original = window.speakText;
    const wrapped = function(message, ...args) { return original.call(this, ensureBoss(message), ...args); };
    wrapped.__v19Boss = true;
    window.speakText = wrapped;
  }
  if (typeof window.raiseAlert === 'function' && !window.raiseAlert.__v19Boss) {
    const original = window.raiseAlert;
    const wrapped = function(title, spoken, options) { return original.call(this, title, ensureBoss(spoken), options); };
    wrapped.__v19Boss = true;
    window.raiseAlert = wrapped;
  }

  // Premium Executive Command Deck.
  function insertExecutiveDeck() {
    const welcome = document.querySelector('#overview > .welcome');
    if (!welcome || $('ceoCommandDeck')) return;
    const deck = document.createElement('section');
    deck.id = 'ceoCommandDeck';
    deck.className = 'ceo-command-deck';
    deck.setAttribute('aria-label', 'Executive command center');
    deck.innerHTML = `
      <header class="ceo-deck-head">
        <div class="ceo-deck-id">
          <div class="ceo-deck-topline"><span class="ceo-live-dot"></span><span>EXECUTIVE COMMAND CENTER</span><span class="ceo-deck-date" id="ceoDeckDate">TODAY</span></div>
          <h2 id="ceoBossGreeting">Good day, Boss.</h2>
          <p id="ceoExecutiveSummary">Your priorities, schedule and important conversations in one place.</p>
        </div>
        <div class="ceo-deck-actions">
          <button type="button" data-ceo-action="brief"><span>✦</span><b>Executive brief</b></button>
          <button type="button" data-ceo-action="task"><span>＋</span><b>Capture task</b></button>
          <button type="button" data-ceo-action="compose"><span>↗</span><b>Compose mail</b></button>
          <button type="button" data-ceo-action="sync"><span>⟳</span><b>Sync</b></button>
        </div>
      </header>
      <div class="ceo-deck-body">
        <section class="ceo-task-control-panel" aria-label="Task control" title="Aries-created and personally created tasks · completed items stay here until ignored">
          <div class="ceo-pane-head">
            <div><span class="ceo-pane-kicker">TASK CONTROL</span><strong id="ceoTaskHeadline">Your tasks</strong></div>
            <div class="ceo-task-tabs" role="group" aria-label="Filter executive tasks">
              <button type="button" class="is-active" data-ceo-task-filter="all">All</button>
              <button type="button" data-ceo-task-filter="open">To do</button>
              <button type="button" data-ceo-task-filter="done">Completed</button>
            </div>
          </div>
          <div class="ceo-task-control-list" id="ceoTaskControlList"><div class="ceo-empty">Loading your tasks…</div></div>
        </section>
        <section class="ceo-received-mail-panel" aria-label="Received mail from people">
          <div class="ceo-pane-head">
            <div><span class="ceo-pane-kicker">RECEIVED MAIL · REAL PEOPLE</span><strong id="ceoMailHeadline">Waiting for you</strong></div>
            <div class="ceo-pane-tools"><button type="button" class="ceo-scan-btn" id="ceoScanPeople" title="Scan your mailbox and decide who is a real person">⌕ Scan people</button><span class="ceo-count-pill" id="ceoPendingMailCount">0 NEW</span></div>
          </div>
          <div class="ceo-received-mail-list" id="ceoReceivedMailList"><div class="ceo-empty">No new messages from people.</div></div>
          <button type="button" class="ceo-tracking-chip ceo-review-chip" id="ceoReviewChip" hidden></button>
          <button type="button" class="ceo-tracking-chip" id="ceoTrackingChip" hidden></button>
        </section>
      </div>
      <footer class="ceo-deck-foot"><span><i></i> PRIVATE WORKSPACE</span><span class="ceo-mail-policy">Aries never sends a reply for you · Reply opens a draft · Ignore keeps the email in your inbox</span><span id="ceoLastRefresh">LIVE DATA</span></footer>`;
    welcome.insertAdjacentElement('afterend', deck);
    deck.querySelectorAll('[data-ceo-action]').forEach(button => button.addEventListener('click', () => runDeckAction(button.dataset.ceoAction)));
    deck.querySelectorAll('[data-ceo-task-filter]').forEach(button => button.addEventListener('click', () => {
      ceoTaskFilter = button.dataset.ceoTaskFilter;
      deck.querySelectorAll('[data-ceo-task-filter]').forEach(b => b.classList.toggle('is-active', b === button));
      renderExecutiveTaskList(snapshot());
    }));
    deck.querySelector('#ceoScanPeople')?.addEventListener('click', () => window.OneSpacePeople ? window.OneSpacePeople.openPanel() : window.toast?.('People scan is not loaded. Refresh OneSpace.'));
    deck.querySelector('#ceoReviewChip')?.addEventListener('click', () => window.OneSpacePeople?.openPanel());
    deck.querySelector('#ceoTrackingChip')?.addEventListener('click', () => window.ariesRemindOwedReplies?.({force:true}));
    renderExecutiveDeck();
  }
  function runDeckAction(action) {
    if (action === 'brief') {
      window.showPage?.('assistant');
      const input = $('assistantInput');
      if (input) { input.value = 'Give me my executive briefing: top priorities, overdue tasks, important unread mail, people I still owe a reply to, and today’s schedule.'; input.focus(); }
      return;
    }
    if (action === 'task') {
      window.showPage?.('tasks');
      setTimeout(() => $('newTaskInput')?.focus(), 80);
      return;
    }
    if (action === 'compose') { window.openCompose?.(); return; }
    if (action === 'sync') {
      const button = document.querySelector('[data-ceo-action="sync"]');
      if (button) button.disabled = true;
      window.onespaceCloud?.syncGoogle?.({mode:'full'}).then(result => {
        window.toast?.(`Boss, synced ${result?.accountsSynced||0} Google accounts.`);
      }).catch(error => window.toast?.(`Boss, sync failed: ${error.message}`)).finally(() => { if (button) button.disabled = false; });
    }
  }
  function renderExecutiveTaskList(data) {
    const host = $('ceoTaskControlList');
    if (!host) return;
    const all = (data.tasks || []).filter(t => !isIgnoredTask(t));
    let rows = all.filter(t => ceoTaskFilter === 'open' ? !isDone(t) : ceoTaskFilter === 'done' ? isDone(t) : true);
    rows = rows.sort((a,b) => {
      const ad = dateOf(a)?.getTime() ?? Infinity, bd = dateOf(b)?.getTime() ?? Infinity;
      return ad - bd || (isDone(a) === isDone(b) ? 0 : isDone(a) ? 1 : -1);
    });
    host.innerHTML = rows.length ? rows.slice(0,300).map(t => {
      const due = dateOf(t);
      const dueLabel = due ? due.toLocaleDateString([], {weekday:'short',month:'short',day:'numeric',year:'numeric'}) : (t.due || 'No deadline');
      const id = safe(t.id), done = isDone(t), auto = isAriesTask(t);
      const lateDays = !done && due && due.getTime() < Date.now() ? Math.max(1, Math.floor((Date.now() - due.getTime()) / 864e5)) : 0;
      return `<article class="ceo-task-control-row" data-ceo-task-row="${id}">
        <span class="ceo-task-check ${done?'is-done':''}">${done?'✓':'•'}</span>
        <div class="ceo-task-control-copy"><strong>${safe(t.title || 'Untitled task')}</strong><small>${safe(dueLabel)}${lateDays ? ` · <b class="ceo-late">OVERDUE ${lateDays}d</b>` : ''} · ${auto?'AUTO · ARIES':'CREATED BY YOU'}${done?' · COMPLETED':''}</small></div>
        <div class="ceo-task-control-actions">${done?'<span class="ceo-completed-label">Completed</span>':`<button type="button" class="ceo-task-complete" data-ceo-task-complete="${id}">Completed</button>`}<button type="button" class="ceo-task-ignore" data-ceo-task-ignore="${id}">Ignore</button></div>
      </article>`;
    }).join('') : `<div class="ceo-empty">${ceoTaskFilter==='done'?'No completed tasks yet.':'No tasks to show. Add a task or let Aries capture one from your inbox.'}</div>`;
    host.querySelectorAll('[data-ceo-task-complete]').forEach(button => button.addEventListener('click', () => window.completeTaskFromAries?.(button.dataset.ceoTaskComplete)));
    host.querySelectorAll('[data-ceo-task-ignore]').forEach(button => button.addEventListener('click', () => window.ignoreTaskFromAries?.(button.dataset.ceoTaskIgnore)));
  }

  function renderReceivedMail(data) {
    const host = $('ceoReceivedMailList');
    if (!host) return;
    const { unseen, seenOwed } = owedReplies(data);
    const pending = unseen.slice(0, 200);   // scrolls inside the card; nothing older is dropped
    const P = window.OneSpacePeople, review = P ? P.needsReview(data?.emails).length : 0;
    const rv = $('ceoReviewChip');
    if (rv) { rv.hidden = !review; rv.textContent = review ? `● ${review} sender${review === 1 ? '' : 's'} need your call — is it a person? · Review` : ''; }
    const count = $('ceoPendingMailCount');
    if (count) count.textContent = `${unseen.length} NEW`;
    const headline = $('ceoMailHeadline');
    if (headline) headline.textContent = unseen.length ? `${unseen.length} unseen from people` : 'Inbox from people is clear';
    const chip = $('ceoTrackingChip');
    if (chip) {
      chip.hidden = !seenOwed.length;
      chip.textContent = seenOwed.length ? `● Aries is tracking ${seenOwed.length} seen message${seenOwed.length === 1 ? '' : 's'} you still need to reply to · Tap to hear` : '';
    }
    host.innerHTML = pending.length ? pending.map(m => {
      const id = safe(mailKey(m));
      const received = mailTime(m) ? new Date(mailTime(m)).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'Recently';
      const sender = m.name || m.email || 'Unknown sender';
      const initials = String(sender).split(/[\s@.]+/).filter(Boolean).slice(0,2).map(x => x[0]).join('').toUpperCase() || '?';
      return `<article class="ceo-received-mail-row" data-ceo-mail-row="${id}">
        <span class="ceo-mail-avatar" aria-hidden="true">${safe(initials)}</span>
        <div class="ceo-received-mail-copy"><strong>${safe(sender)} <em>${safe(received)}</em></strong><small>${safe(m.subject || '(no subject)')}</small><span>${safe(m.snippet || 'No preview available')}</span></div>
        <div class="ceo-received-mail-actions"><button type="button" class="ceo-mail-open" data-ceo-mail-open="${id}">Open</button><button type="button" class="ceo-mail-seen" data-ceo-mail-seen="${id}" title="Mark as seen in Gmail">Seen</button><button type="button" class="ceo-mail-reply" data-ceo-mail-reply="${id}">Reply</button><button type="button" class="ceo-mail-ignore" data-ceo-mail-ignore="${id}">Ignore</button></div>
      </article>`;
    }).join('') : `<div class="ceo-empty">${seenOwed.length ? 'No unseen messages. Seen messages stay with Aries until you reply.' : 'No unseen messages from real people. New ones appear here instantly.'}</div>`;
    host.querySelectorAll('[data-ceo-mail-open]').forEach(button => button.addEventListener('click', () => window.openMail?.(button.dataset.ceoMailOpen)));
    host.querySelectorAll('[data-ceo-mail-seen]').forEach(button => button.addEventListener('click', () => window.markEmailHandled?.(button.dataset.ceoMailSeen)));
    host.querySelectorAll('[data-ceo-mail-reply]').forEach(button => button.addEventListener('click', () => {
      const id = button.dataset.ceoMailReply;
      if (typeof window.replyToMail === 'function') window.replyToMail(id);
      else { window.openMail?.(id); window.toast?.('Open the message and choose Reply.'); }
    }));
    host.querySelectorAll('[data-ceo-mail-ignore]').forEach(button => button.addEventListener('click', () => window.ignoreExecutiveMail?.(button.dataset.ceoMailIgnore)));
  }

  window.ignoreExecutiveMail = function(id) {
    const key = String(id || '');
    if (!key) return;
    ignoredMailIds.add(key); persistIgnoredMail();
    renderReceivedMail(snapshot());
    window.toast?.('Ignored for follow-up. The email remains in your inbox.');
  };
  window.isExecutiveMailIgnored = id => ignoredMailIds.has(String(id || ''));

  // Completed tasks remain visible in the Executive Command panel until explicitly ignored.
  window.completeTaskFromAries = async function(id) {
    const list = typeof tasks !== 'undefined' && Array.isArray(tasks) ? tasks : [];
    const task = list.find(t => String(t.id) === String(id));
    if (!task) return false;
    if (isDone(task)) return true;
    const previous = {done:task.done,status:task.status};
    task.done = true; task.status = 'completed';
    try {
      const saved = await window.onespaceCloud?.saveTask?.(task);
      if (saved) task.id = saved;
      await window.onespaceCloud?.logAriesAction?.({action_type:'task_completed',action_label:'Completed: '+task.title,target_type:'task',target_id:String(task.id),status:'succeeded'});
      window.saveLocalState?.(); window.renderTasks?.(); window.renderAriesTaskCalendar?.(); renderExecutiveDeck();
      window.toast?.('Task marked completed. It stays in your task history until you ignore it.');
      return true;
    } catch (error) {
      task.done = previous.done; task.status = previous.status;
      window.renderTasks?.(); renderExecutiveDeck();
      window.toast?.('Could not save task completion: '+(error.message||'cloud error'));
      return false;
    }
  };
  window.ignoreTaskFromAries = async function(id) {
    const list = typeof tasks !== 'undefined' && Array.isArray(tasks) ? tasks : [];
    const task = list.find(t => String(t.id) === String(id));
    if (!task) return false;
    const previous = {ignored:task.ignored,description:task.description};
    task.ignored = true;
    const description = String(task.description || '');
    task.description = /^Ignored:\s*(?:true|yes|1)\s*$/mi.test(description) ? description : (description ? description+'\n' : '')+'Ignored: true';
    try {
      const saved = await window.onespaceCloud?.saveTask?.(task);
      if (saved) task.id = saved;
      await window.onespaceCloud?.logAriesAction?.({action_type:'task_ignored',action_label:'Ignored: '+task.title,target_type:'task',target_id:String(task.id),status:'succeeded'});
      window.saveLocalState?.(); window.renderTasks?.(); window.renderAriesTaskCalendar?.(); renderExecutiveDeck();
      window.toast?.('Task ignored. It remains saved in the Ignored view.');
      return true;
    } catch (error) {
      task.ignored = previous.ignored; task.description = previous.description;
      window.renderTasks?.(); renderExecutiveDeck();
      window.toast?.('Could not save ignore state: '+(error.message||'cloud error'));
      return false;
    }
  };

  function renderExecutiveDeck() {
    const deck = $('ceoCommandDeck');
    if (!deck) return;
    const data = snapshot(), now = new Date(), today = dayKey(now);
    const open = data.tasks.filter(t => !isDone(t) && !isIgnoredTask(t));
    const unread = data.emails.filter(m => (m.unread || m.is_read === false) && !m.outbound && (m.folder||'inbox') === 'inbox');
    const todayEvents = data.events.filter(e => {
      const d = e.startsAtISO ? new Date(e.startsAtISO) : e.dateISO ? new Date(e.dateISO+'T00:00:00') : null;
      return d && !Number.isNaN(d.getTime()) && dayKey(d) === today;
    });
    const urgentTasks = open.filter(t => weight(t) >= 3);
    const importantMail = unread.filter(m => m.important || m.is_important || /urgent|action required|payment|approval|deadline|invitation|meeting|invoice/i.test(`${m.subject||''} ${m.snippet||''}`));
    const owed = owedReplies(data);
    const g=$('ceoBossGreeting');
    if(g)g.textContent=`Good ${now.getHours()<12?'morning':now.getHours()<17?'afternoon':'evening'}, Boss.`;
    const date=$('ceoDeckDate');
    if(date)date.textContent=now.toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'}).toUpperCase();
    const summary=$('ceoExecutiveSummary');
    if(summary){
      const bits=[`${open.length} open task${open.length===1?'':'s'}`,`${todayEvents.length} meeting${todayEvents.length===1?'':'s'} today`];
      const people=owed.unseen.length+owed.seenOwed.length;
      summary.textContent=`${bits.join(' · ')} · ${people?`${people} ${people===1?'person is':'people are'} waiting for your reply`:'no replies owed'}${urgentTasks.length?` · ${urgentTasks.length} high priority`:''}.`;
    }
    const headline=$('ceoTaskHeadline'); if(headline) headline.textContent=open.length?`${open.length} to do${urgentTasks.length?` · ${urgentTasks.length} high priority`:''}`:'All clear';
    const set=(id,value)=>{const e=$(id);if(e)e.textContent=value;};
    set('ceoOpenTasks',open.length);set('ceoUnreadMail',unread.length);set('ceoTodayEvents',todayEvents.length);set('ceoGoogleAccounts',data.accounts.length ? 1 : 0);
    set('ceoTaskSub',`${urgentTasks.length} high or urgent`);set('ceoMailSub',`${importantMail.length} marked or detected important`);set('ceoEventSub',todayEvents.length?'Across your selected calendar':'No meetings scheduled');
    renderExecutiveTaskList(data);
    renderReceivedMail(data);
    try { window.renderPriorityEmail?.(); } catch (_) {}
    set('ceoLastRefresh',`UPDATED ${now.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}`);
  }

  window.renderExecutiveDeck = renderExecutiveDeck;

  // Theme palette: presets can be used in both light and dark modes.
  const themeLabels = {
    studio:'Studio', noir:'Noir', nexus:'Nexus', aurora:'Aurora Glass',
    ocean:'Ocean', orchid:'Orchid', sage:'Sage', graphite:'Graphite', sunset:'Sunset'
  };
  function addThemePalette() {
    const select=$('visualPreset');
    if(select) {
      Object.entries(themeLabels).forEach(([value,label]) => {
        if(![...select.options].some(o=>o.value===value)) select.add(new Option(label,value));
      });
    }
    const settings=document.querySelector('#settings .settings-card, #settings .panel.settings-card');
    const visualField=select?.closest('.setting-field');
    if(!visualField || $('onespaceThemePalette')) return;
    const wrap=document.createElement('div');
    wrap.id='onespaceThemePalette';
    wrap.className='onespace-theme-palette';
    wrap.innerHTML=`<div class="onespace-theme-palette-head"><b>Theme collection</b><small>iOS-inspired glass, calm neutrals and cinematic dark themes</small></div><div class="onespace-theme-swatches">${Object.entries(themeLabels).map(([key,label])=>`<button type="button" data-theme-choice="${key}" class="theme-swatch theme-${key}" aria-label="${label} theme"><span></span><b>${label}</b></button>`).join('')}</div>`;
    visualField.insertAdjacentElement('afterend',wrap);
    wrap.querySelectorAll('[data-theme-choice]').forEach(btn=>btn.addEventListener('click',()=>{
      const mode=$('appearanceMode')?.value || (document.body.classList.contains('dark')?'dark':'light');
      window.applyOneSpaceTheme?.(btn.dataset.themeChoice,mode);
      if(select)select.value=btn.dataset.themeChoice;
      syncThemeSwatches();
    }));
    select?.addEventListener('change',()=>syncThemeSwatches());
  }
  function syncThemeSwatches() {
    const chosen=document.body.dataset.skin||localStorage.getItem('onespaceVisualPreset')||'studio';
    document.querySelectorAll('[data-theme-choice]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.themeChoice===chosen)));
  }

  // Four Google accounts total: the primary account plus three additional accounts.
  async function connectedGoogleRows() {
    const client=window.onespaceAuthClient;
    if(!client) return [];
    const {data:{user}}=await client.auth.getUser();
    if(!user) return [];
    const {data,error}=await client.from('connected_accounts').select('id,email,display_name,provider_account_id,connection_status,last_synced_at,scopes').eq('user_id',user.id).eq('provider','google').eq('connection_status','connected').order('updated_at',{ascending:false}).limit(4);
    if(error) throw error;
    return data||[];
  }
  function renderAccountHub() {
    const host=$('onespaceAccountHub');
    if(!host) return;
    const data=snapshot(), rows=data.accounts||[];
    const count=rows.length;
    host.innerHTML=`
      <div class="account-hub-head"><div><span>UNIFIED GOOGLE WORKSPACE</span><h3>${count} of 4 accounts connected</h3><p>One inbox, one calendar and one Drive view. Choose an account when composing or filter by account in Mail.</p></div><button class="ceo-account-add" type="button" ${count>=4?'disabled':''} id="ceoAddGoogle">${count>=4?'Limit reached':'＋ Add Google account'}</button></div>
      <div class="account-hub-grid">${rows.map((a,i)=>`<article class="account-hub-card"><div class="account-hub-avatar">${i===0?'G':String(i+1)}</div><div class="account-hub-copy"><b>${safe(a.email||a.displayName||`Google account ${i+1}`)}</b><small>${safe(a.services||'Gmail · Calendar · Drive')}</small><small class="account-hub-last">${a.lastSyncedAt?'Last sync '+safe(new Date(a.lastSyncedAt).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})):'Connected · waiting for sync'}</small></div><button type="button" class="account-hub-sync" data-sync-account="${safe(a.id)}" aria-label="Sync ${safe(a.email||'Google account')}">↻</button></article>`).join('') || '<div class="account-hub-empty">No Google accounts connected yet. Connect your primary Google account to begin.</div>'}</div>
      <div class="account-hub-footer"><span>Account data stays separated by its Google account ID.</span><button type="button" id="ceoSyncAllAccounts">Sync all accounts ↻</button></div>`;
    $('ceoAddGoogle')?.addEventListener('click',()=>window.connectOneSpaceProvider?.('google'));
    $('ceoSyncAllAccounts')?.addEventListener('click',async()=>{try{const r=await window.onespaceCloud?.syncGoogle?.({mode:'full'});window.toast?.(`Boss, synced ${r?.accountsSynced||0} Google accounts.`);}catch(e){window.toast?.(`Boss, ${e.message}`);}});
    host.querySelectorAll('[data-sync-account]').forEach(btn=>btn.addEventListener('click',async()=>{btn.disabled=true;try{await window.onespaceCloud?.syncGoogle?.({mode:'full',accountId:btn.dataset.syncAccount});window.toast?.('Boss, account sync completed.');}catch(e){window.toast?.(`Boss, ${e.message}`);}finally{btn.disabled=false;}}));
  }
  function refreshAccountFilters() {
    const select=$('mailFilter');
    if(!select) return;
    const current=select.value;
    [...select.querySelectorAll('option[data-google-account]')].forEach(o=>o.remove());
    const data=snapshot();
    (data.accounts||[]).forEach(a=>{
      const option=new Option(a.email||a.displayName||'Google account',`account:${a.id}`);
      option.dataset.googleAccount='1';select.add(option);
    });
    if([...select.options].some(o=>o.value===current))select.value=current;
    else select.value='all';
  }

  // Inbox wake-up watcher. First load is a quiet baseline; later syncs trigger only on new IDs.
  let baselineUser='', knownMail=new Set(), knownTasks=new Set();
  const wakeEnabled=()=>localStorage.getItem('onespaceAriesMailWake')!=='0';
  function showWake(title,body,tag='onespace-wake') {
    const text=ensureBoss(body);
    if(typeof window.raiseAlert==='function') window.raiseAlert(title,text,{notify:true});
    else window.toast?.(text);
    if(wakeEnabled() && 'Notification' in window && Notification.permission==='granted') {
      try { new Notification('OneSpace · '+title,{body:text,tag,icon:'icons/icon-192.png'}); } catch (_) {}
    }
  }
  function processNewData(event) {
    const userId=event?.detail?.userId||'local';
    const data=snapshot();
    const storageKey=`onespaceV19Known:${userId}`;
    if(userId!==baselineUser) {
      baselineUser=userId;
      loadIgnoredMail(userId);
      try {
        const saved=JSON.parse(localStorage.getItem(storageKey)||'null');
        knownMail=new Set(saved?.mail||[]);
        knownTasks=new Set(saved?.tasks||[]);
      } catch (_) { knownMail=new Set();knownTasks=new Set(); }
      if(!knownMail.size && data.emails.length) data.emails.forEach(m=>{if(m.id)knownMail.add(String(m.id));});
      if(!knownTasks.size && data.tasks.length) data.tasks.forEach(t=>{if(t.id)knownTasks.add(String(t.id));});
      try{localStorage.setItem(storageKey,JSON.stringify({mail:[...knownMail].slice(-1500),tasks:[...knownTasks].slice(-1500)}));}catch(_){}
      renderExecutiveDeck();renderAccountHub();refreshAccountFilters();
      return;
    }
    const newMail=data.emails.filter(m=>m.id&&!knownMail.has(String(m.id))&&!m.outbound&&(m.folder||'inbox')==='inbox');
    const newTasks=data.tasks.filter(t=>t.id&&!knownTasks.has(String(t.id))&&!isDone(t)&&!isIgnoredTask(t));
    data.emails.forEach(m=>{if(m.id)knownMail.add(String(m.id));});
    data.tasks.forEach(t=>{if(t.id)knownTasks.add(String(t.id));});
    try{localStorage.setItem(storageKey,JSON.stringify({mail:[...knownMail].slice(-1500),tasks:[...knownTasks].slice(-1500)}));}catch(_){}
    if(wakeEnabled() && newMail.length) {
      const important=newMail.filter(m=>m.important||m.is_important||/urgent|action required|payment|approval|deadline|invoice|security alert/i.test(`${m.subject||''} ${m.snippet||''}`));
      const chosen=(important.length?important:newMail).slice(0,2);
      chosen.forEach(m=>showWake(important.length?'Priority email received':'New email received',`New message from ${m.name||m.email||'a sender'}: ${m.subject||'No subject'}.`,String(m.id)));
    }
    const urgentNew=newTasks.filter(t=>weight(t)>=3);
    urgentNew.slice(0,1).forEach(t=>showWake('New priority task',`A new ${String(t.priority||'high').toLowerCase()} priority task was added: ${t.title}.`,'task-'+t.id));
    renderExecutiveDeck();renderAccountHub();refreshAccountFilters();
  }
  function configureWakeSetting() {
    const input=$('ariesMailWakeSetting');
    if(!input)return;
    input.checked=wakeEnabled();
    const row=input.closest('.settings-row');
    if(row && !row.querySelector('#ariesWakePermissionButton')) {
      const button=document.createElement('button');
      button.id='ariesWakePermissionButton';button.type='button';button.className='textbtn';
      button.textContent='Allow browser alerts';
      button.addEventListener('click',async()=>{
        if(!('Notification' in window)){window.toast?.('Boss, this browser does not support desktop notifications.');return;}
        try { const result=await Notification.requestPermission();window.toast?.(result==='granted'?'Boss, browser alerts are enabled.':'Boss, browser alerts were not allowed.'); }
        catch(error){window.toast?.(`Boss, could not enable browser alerts: ${error.message}`);}
      });
      row.querySelector('.settings-copy')?.appendChild(button);
    }
    input.addEventListener('change',async()=>{
      localStorage.setItem('onespaceAriesMailWake',input.checked?'1':'0');
      if(input.checked && 'Notification' in window && Notification.permission==='default') {
        try { await Notification.requestPermission(); } catch (_) {}
      }
      if(input.checked && 'Notification' in window && Notification.permission==='denied') window.toast?.('Boss, browser notifications are blocked. Allow them in site settings.');
      else window.toast?.(input.checked?'Boss, inbox wake-ups enabled.':'Boss, inbox wake-ups paused.');
    });
  }

  function install() {
    loadIgnoredMail('local');
    insertExecutiveDeck();
    addThemePalette();
    configureWakeSetting();
    renderAccountHub();
    refreshAccountFilters();
    if(window.applyOneSpaceTheme) {
      const current=document.body.dataset.skin||localStorage.getItem('onespaceVisualPreset')||'studio';
      const mode=$('appearanceMode')?.value || (document.body.classList.contains('dark')?'dark':'light');
      const original=window.applyOneSpaceTheme;
      window.applyOneSpaceTheme=function(theme,themeMode,save=true){const result=original(theme,themeMode,save);syncThemeSwatches();return result;};
      window.applyOneSpaceTheme(current,mode,false);
    }
    syncThemeSwatches();
    const reduceMotion=$('reduceMotion');
    const syncReducedMotion=()=>document.body.classList.toggle('reduce-motion',!!reduceMotion?.checked);
    syncReducedMotion();
    reduceMotion?.addEventListener('change',syncReducedMotion);
    const existingConnect=window.connectOneSpaceProvider;
    if(typeof existingConnect==='function'&&!existingConnect.__v19Limit) {
      const wrapped=async function(provider) {
        if(provider==='google') {
          try {
            const rows=await connectedGoogleRows();
            if(rows.length>=4) {
              const msg='Boss, the maximum of four Google accounts is already connected. Disconnect one before adding another.';
              window.showIntegrationFeedback?.(msg,'error');
              window.toast?.(msg);
              return;
            }
          } catch(error) {
            window.toast?.(`Boss, could not verify connected accounts: ${error.message}`);
            return;
          }
        }
        return existingConnect.call(this,provider);
      };
      wrapped.__v19Limit=true;
      window.connectOneSpaceProvider=wrapped;
    }
    window.addEventListener('onespace:data-loaded',processNewData);
    window.addEventListener('onespace:people-updated',()=>{renderExecutiveDeck();});
    window.addEventListener('onespace:google-auto-synced',()=>{renderExecutiveDeck();renderAccountHub();refreshAccountFilters();});
    window.addEventListener('onespace:aries-reply-sent',()=>setTimeout(()=>renderReceivedMail(snapshot()),500));
    if(window.getOneSpaceSnapshot) {
      const current=snapshot();
      if(current.accounts?.length || current.tasks?.length || current.emails?.length) {
        window.onespaceCloud?.currentUser?.().then(user=>processNewData({detail:{userId:user.id}})).catch(()=>processNewData({detail:{userId:'local'}}));
      }
    }
    // Keep deck clock and summary current without excessive rendering.
    setInterval(renderExecutiveDeck,60000);
    const addMailFilter=()=>{refreshAccountFilters();};
    $('mailFilter')?.addEventListener('focus',addMailFilter);
    document.querySelectorAll('.theme-toggle').forEach(btn=>btn.addEventListener('click',()=>setTimeout(syncThemeSwatches,30)));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});
  else install();
})();
