/* OneSpace V40 — Realtime automation layer
 *
 * Before V40 the screen only refreshed after a Google pull (5 min) or a manual sync. Anything written to
 * the database by another device, the Aries server scan, a task save or the Google sync function stayed
 * invisible until then. This layer closes that gap with three independent paths, all ending in the same
 * single reload (onespaceCloud.load), which re-renders Overview, Mail, Tasks, Calendar, Drive and Contacts:
 *
 *   1. Supabase Realtime (postgres_changes) on the user's own rows        -> instant
 *   2. Database re-check every 30 s while the tab is visible (fallback)   -> <= 30 s, works with no setup
 *   3. Re-check on tab focus, network return and page show                -> immediate catch-up
 *
 * Reading the database is cheap; Google itself is still pulled by the auto-sync timer in
 * onespace-supabase-data.js (1 min floor). Realtime needs SUPABASE_V40_REALTIME.sql applied once.
 */
(() => {
  'use strict';
  if (window.__onespaceV40Realtime) return;
  window.__onespaceV40Realtime = true;

  // connected_accounts is intentionally absent: its browser access is column-limited (V23), which Realtime
  // cannot authorise. Account changes (last sync time) arrive with the sync itself and the 30 s re-check.
  const TABLES = ['email_messages', 'calendar_events', 'tasks', 'drive_files', 'contacts', 'daily_notes'];
  const DEBOUNCE_MS = 350;        // merge bursts (a sync writes many rows) into one reload
  const MAX_WAIT_MS = 2500;       // ...but never hold an update back longer than this
  const POLL_MS = 30000;          // fallback re-check while visible
  const MIN_GAP_MS = 8000;        // poll/focus skip if data was loaded this recently

  const state = { mode: 'connecting', channel: null, userId: null, lastLoadAt: 0, timer: null, firstEventAt: 0, running: false, again: false, pollTimer: null, retry: 0, retryTimer: null };
  const client = () => window.onespaceAuthClient || null;
  const cloud = () => window.onespaceCloud || null;

  function setMode(mode, detail) {
    window.__onespaceRealtimeMode = mode;
    if (state.mode === mode && !detail) return;
    state.mode = mode;
    paint();
    window.dispatchEvent(new CustomEvent('onespace:realtime-status', { detail: { mode, detail: detail || '' } }));
  }

  function paint() {
    const el = document.getElementById('liveRealtimeState');
    if (!el) return;
    const text = {
      live: 'Live · changes appear instantly',
      polling: 'Checking every 30 s · run SUPABASE_V40_REALTIME.sql for instant updates',
      connecting: 'Connecting live updates…',
      offline: 'Offline · will catch up when the connection returns'
    }[state.mode] || '';
    el.textContent = text;
    el.dataset.mode = state.mode;
  }

  /* ---------------- reload pipeline (debounced, single-flight, never stale) ---------------- */
  function schedule(reason) {
    const now = Date.now();
    if (!state.firstEventAt) state.firstEventAt = now;
    clearTimeout(state.timer);
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - (now - state.firstEventAt)));
    state.timer = setTimeout(() => { state.firstEventAt = 0; run(reason); }, wait);
  }

  async function run(reason) {
    if (!cloud()?.load || !client()) return;
    if (state.running) { state.again = true; return; }   // an event arrived mid-load: load once more afterwards
    state.running = true;
    try {
      do {
        state.again = false;
        await cloud().load({ fresh: true, background: true });
        state.lastLoadAt = Date.now();
      } while (state.again);
    } catch (error) {
      console.warn('OneSpace realtime reload (' + reason + '):', error);
    } finally { state.running = false; }
  }

  /* ---------------- Supabase Realtime ---------------- */
  function unsubscribe() {
    clearTimeout(state.retryTimer);
    const c = client();
    if (state.channel && c) { try { c.removeChannel(state.channel); } catch (_) { /* already gone */ } }
    state.channel = null;
  }

  function subscribe(userId) {
    const c = client();
    if (!c || !userId || typeof c.channel !== 'function') { setMode('polling'); return; }
    if (state.channel && state.userId === userId) return;
    unsubscribe();
    state.userId = userId;
    setMode('connecting');
    let channel = c.channel('onespace-live-' + userId);
    TABLES.forEach((table) => {
      // INSERT/UPDATE are filtered to this user's rows (RLS also applies).
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: 'user_id=eq.' + userId }, () => schedule(table));
      // Supabase cannot filter DELETE events; they carry no row data, so just treat any as a cue to re-check.
      channel = channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, () => schedule(table + ':delete'));
    });
    channel.subscribe((status, error) => {
      if (state.channel !== channel && state.channel !== null) return;
      if (status === 'SUBSCRIBED') {
        state.retry = 0;
        setMode('live');
        schedule('subscribed');          // catch anything written while we were not listening
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (error) console.warn('OneSpace realtime:', status, error.message || error);
        setMode(navigator.onLine === false ? 'offline' : 'polling');
        retrySoon(userId);
      }
    });
    state.channel = channel;
  }

  function retrySoon(userId) {
    clearTimeout(state.retryTimer);
    const delay = Math.min(120000, 5000 * Math.pow(2, state.retry++));   // 5 s, 10 s, 20 s … 2 min
    state.retryTimer = setTimeout(() => { if (state.userId === userId) { unsubscribe(); state.channel = null; subscribe(userId); } }, delay);
  }

  /* ---------------- fallback poll and catch-up triggers ---------------- */
  function startPoll() {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (document.hidden || navigator.onLine === false || !state.userId) return;
      if (Date.now() - state.lastLoadAt < MIN_GAP_MS) return;
      run('poll');
    }, POLL_MS);
  }

  function catchUp(reason) {
    if (!state.userId || navigator.onLine === false) return;
    if (Date.now() - state.lastLoadAt < MIN_GAP_MS) return;
    run(reason);
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) catchUp('visible'); });
  window.addEventListener('focus', () => catchUp('focus'));
  window.addEventListener('pageshow', () => catchUp('pageshow'));
  window.addEventListener('online', () => { setMode(state.channel ? 'live' : 'polling'); run('online'); if (state.userId && !state.channel) subscribe(state.userId); });
  window.addEventListener('offline', () => setMode('offline'));

  // Any load that finishes (ours, a manual sync, the Google timer) counts as "fresh".
  window.addEventListener('onespace:data-loaded', (event) => {
    state.lastLoadAt = Date.now();
    const id = event.detail?.userId || window.onespaceActiveUserId;
    if (id) { if (state.userId !== id) subscribe(id); if (!state.pollTimer) startPoll(); }
    paint();
  });
  window.addEventListener('onespace:authenticated', (event) => {
    const id = event.detail?.user?.id || window.onespaceActiveUserId;
    if (id) { subscribe(id); startPoll(); }
  });
  window.addEventListener('onespace:signed-out', () => {
    clearTimeout(state.timer); clearInterval(state.pollTimer); state.pollTimer = null;
    unsubscribe(); state.userId = null; state.running = false; state.again = false;
    setMode('connecting');
  });

  // Keep the status line alive when the Overview live bar is built later than this script.
  const mount = setInterval(() => { if (document.getElementById('liveRealtimeState')) { paint(); clearInterval(mount); } }, 700);
  setTimeout(() => clearInterval(mount), 30000);

  window.onespaceRealtime = { status: () => state.mode, refreshNow: () => run('manual'), tables: TABLES.slice() };

  // Recover when auth finished before this script attached its listeners.
  const id0 = window.onespaceActiveUserId;
  if (id0) { subscribe(id0); startPoll(); }
})();
