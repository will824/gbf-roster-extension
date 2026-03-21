// ── GBF Roster — Background Service Worker ──────────────────────────────────
// Responsibilities:
//   1. Open / focus the viewer tab when the extension icon is clicked
//   2. Receive parsed items from content.js and merge into chrome.storage.local
//   3. Relay pagination info to the viewer for live status display

'use strict';

const VIEWER_URL = chrome.runtime.getURL('viewer/viewer.html');

// ── Icon click → open or focus viewer tab ──────────────────────────────────
chrome.action.onClicked.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: VIEWER_URL });
  if (tabs.length > 0) {
    // Already open — just focus it
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    chrome.tabs.create({ url: VIEWER_URL });
  }
});

// ── Message handler from content.js and viewer ─────────────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'GBF_ITEMS') {
    handleItems(msg).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'GBF_CLEAR') {
    clearStore().then(() => sendResponse({ ok: true }));
    return true;
  }
  // Viewer requests a DB fetch — background has no CORS restrictions
  if (msg.type === 'FETCH_DB') {
    fetchDB(msg.url).then(result => sendResponse(result));
    return true;
  }
});

// Fetch a DB URL with no CORS restrictions (background service worker privilege)
async function fetchDB(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function handleItems({ category, items, pagination }) {
  const result = await chrome.storage.local.get(['characters', 'weapons', 'summons', 'pagination', 'session_added']);

  const store = {
    characters: result.characters || [],
    weapons:    result.weapons    || [],
    summons:    result.summons    || [],
  };

  let added = 0;
  items.forEach(item => {
    const idx = store[category].findIndex(x => x.instance_id === item.instance_id);
    if (idx === -1) {
      store[category].push(item);
      added++;
    } else {
      // Upsert: patch stored item with any new fields, prioritising non-empty element
      const stored = store[category][idx];
      store[category][idx] = {
        ...stored,
        ...item,
        element: item.element || stored.element,
      };
    }
  });

  const update = {
    [category]: store[category],
    pagination,
    last_updated: Date.now(),
    session_added: (result.session_added || 0) + added,
  };

  await chrome.storage.local.set(update);
}

async function clearStore() {
  await chrome.storage.local.set({
    characters:    [],
    weapons:       [],
    summons:       [],
    pagination:    {},
    last_updated:  Date.now(),
    session_added: 0,
  });
}
