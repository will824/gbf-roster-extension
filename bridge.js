// ── GBF Roster — Bridge Content Script (Isolated World) ──────────────────────
// Runs in the default ISOLATED world, which has guaranteed access to chrome.runtime.
// Listens for postMessage events from content.js (MAIN world) and relays them
// to background.js via chrome.runtime.sendMessage.

'use strict';

window.addEventListener('message', event => {
  // Only handle messages from the same page tagged with our sentinel.
  if (event.source !== window || !event.data?.__gbfRoster) return;

  const { __gbfRoster, ...msg } = event.data;
  try {
    chrome.runtime.sendMessage(msg).catch(() => {
      // Background service worker may be sleeping — ignore
    });
  } catch (_) {
    // Extension context invalidated (extension reloaded while page is open) — ignore
  }
});

console.log('[GBF Roster] Bridge active ✅');
