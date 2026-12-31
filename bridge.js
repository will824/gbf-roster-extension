// ── GBF Roster — Bridge Content Script (Isolated World) ──────────────────────
// Runs in the default ISOLATED world, which has guaranteed access to chrome.runtime.
// Listens for postMessage events from content.js (MAIN world) and relays them
// to background.js via chrome.runtime.sendMessage.

'use strict';

window.addEventListener('message', event => {
  // Only handle messages from the same page tagged with our sentinel.
  if (event.source !== window || !event.data?.__gbfRoster) return;
  // The page can post anything: relay captures only, never clear or fetch.
  if (!['GBF_ITEMS', 'GBF_CRATE_RECEIVED', 'GBF_STASHES'].includes(event.data.type)) return;

  const { __gbfRoster, ...msg } = event.data;
  try {
    chrome.runtime.sendMessage(msg).then(answer => {
      // Refused because of a pause or Resume this page has not heard of
      if (answer?.stale) postSyncState();
    }).catch(() => {
      // Background service worker may be sleeping — ignore
    });
  } catch (_) {
    // Extension context invalidated (extension reloaded while page is open) — ignore
  }
});

console.log('[GBF Roster] Bridge active ✅');

// ── Sync-enabled relay ───────────────────────────────────────────────────────
// Post the persisted sync state to the MAIN world so content.js can read it on load.
function postSyncState() {
  chrome.storage.local.get(['sync_enabled', 'sync_session'], res => {
    window.postMessage({
      __gbfRosterSync: true, syncEnabled: res.sync_enabled !== false, session: res.sync_session ?? null,
    }, '*');
  });
}
postSyncState();

// Relay any future toggle changes from the viewer to the page.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && ('sync_enabled' in changes || 'sync_session' in changes)) postSyncState();
});
