import assert from 'node:assert/strict';
class GoogleApiError extends Error { constructor(m, status){ super(m); this.status=status; } }
// faithful copy of the patched Gmail block
async function gmailBlock({ startToken, list, throttled }) {
  const metadata = { gmailFullSyncPageToken: startToken || undefined };
  let pageToken = startToken, pages = 0, tokenRestarted = false, got = null;
  do {
    let page;
    try { page = await list(pageToken); }
    catch (error) {
      if (error instanceof GoogleApiError && error.status === 400 && pageToken) { pageToken = null; tokenRestarted = true; delete metadata.gmailFullSyncPageToken; page = await list(null); }
      else throw error;
    }
    got = page; pageToken = page.nextPageToken || null; pages++;
  } while (pageToken && pages < 1);
  if (throttled) { if (startToken && !tokenRestarted) metadata.gmailFullSyncPageToken = startToken; else metadata.gmailFullSyncRestart = true; }
  else if (pageToken) { metadata.gmailFullSyncPageToken = pageToken; }
  return { metadata, got };
}
// 1) stale token -> restarts and saves the NEW cursor
let calls = [];
let r = await gmailBlock({ startToken: 'STALE', list: async t => { calls.push(t); if (t === 'STALE') throw new GoogleApiError('Invalid Value', 400); return { messages: [1], nextPageToken: 'FRESH' }; } });
assert.deepEqual(calls, ['STALE', null]); assert.equal(r.metadata.gmailFullSyncPageToken, 'FRESH');
// 2) stale token + throttled: must NOT re-save the dead token
r = await gmailBlock({ startToken: 'STALE', throttled: true, list: async t => { if (t === 'STALE') throw new GoogleApiError('Invalid Value', 400); return { messages: [] }; } });
assert.equal(r.metadata.gmailFullSyncPageToken, undefined); assert.equal(r.metadata.gmailFullSyncRestart, true);
// 3) good token untouched
r = await gmailBlock({ startToken: 'OK', list: async t => ({ messages: [1], nextPageToken: 'NEXT' }) }); assert.equal(r.metadata.gmailFullSyncPageToken, 'NEXT');
// 4) 400 with NO saved token is a real error, not swallowed
await assert.rejects(gmailBlock({ startToken: null, list: async () => { throw new GoogleApiError('Bad', 400); } }), e => e.status === 400);
// 5) non-400 errors (quota 429) are not swallowed
await assert.rejects(gmailBlock({ startToken: 'OK', list: async () => { throw new GoogleApiError('quota', 429); } }), e => e.status === 429);
console.log('gmail self-heal: 5 checks passed');
