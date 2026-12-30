// ── GBF Roster — Background Service Worker ──────────────────────────────────
// Responsibilities:
//   1. Open / focus the viewer tab when the extension icon is clicked
//   2. Be the only writer of the roster: captures, imports and clears go
//      through one queue
//   3. Track scans, and delete items only after a complete one
//   4. Fetch the gbf.wiki DB for the viewer
//
// Rule for everything here: keeping a stale item is acceptable, deleting an
// owned item is not.

'use strict';

const VIEWER_URL  = chrome.runtime.getURL('viewer/viewer.html');
const GAME_ORIGIN = 'https://game.granbluefantasy.jp';
const WIKI_ORIGIN = 'https://gbf.wiki';
const CATEGORIES  = ['characters', 'weapons', 'summons'];
const PLACE_RE    = /^(inventory|stash:[\w-]+)$/;
const SCAN_TTL_MS = 60 * 60 * 1000;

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

// ── Message handler from the bridge and the viewer ─────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(
    sendResponse,
    e => sendResponse({ ok: false, error: e.message }),
  );
  return true;
});

async function handleMessage(msg, sender) {
  const refused = { ok: false, error: 'Message refused' };

  switch (msg?.type) {
    case 'GBF_ITEMS':
      if (!isFromGame(sender) || !isValidCapture(msg)) return refused;
      await enqueue(() => handleItems(msg));
      return { ok: true };

    case 'GBF_CLEAR':
      if (!isFromViewer(sender)) return refused;
      await enqueue(clearStore);
      return { ok: true };

    case 'GBF_IMPORT': {
      if (!isFromViewer(sender)) return refused;
      const { lists, error } = readImport(msg.data);
      if (error) return { ok: false, error };
      return { ok: true, added: await enqueue(() => importRoster(lists)) };
    }

    // Viewer requests a DB fetch — background has no CORS restrictions
    case 'FETCH_DB':
      if (!isFromViewer(sender) || originOf(msg.url) !== WIKI_ORIGIN) return refused;
      return fetchDB(msg.url);

    default:
      return refused;
  }
}

// ── Senders ────────────────────────────────────────────────────────────────
function originOf(url) {
  try { return new URL(url).origin; } catch (_) { return ''; }
}

function isFromGame(sender) {
  return sender?.id === chrome.runtime.id && !!sender.tab && originOf(sender.url) === GAME_ORIGIN;
}

function isFromViewer(sender) {
  return sender?.id === chrome.runtime.id && String(sender.url).split(/[?#]/)[0] === VIEWER_URL;
}

function isValidCapture({ category, items, place }) {
  return CATEGORIES.includes(category)
    && Array.isArray(items)
    && (place == null || (typeof place === 'string' && PLACE_RE.test(place)));
}

// ── Write queue ────────────────────────────────────────────────────────────
// Every write reads, changes and saves storage, so two at once would lose items.
let writeQueue = Promise.resolve();

function enqueue(job) {
  const result = writeQueue.then(job).catch(async e => {
    await recordError(e);
    throw e;
  });
  writeQueue = result.catch(() => {});   // a failed job must not block later ones
  return result;
}

// Shown by the viewer until the next good save sets `last_error` back to null.
async function recordError(e) {
  console.error('[GBF Roster] Save failed:', e.message);
  try {
    await chrome.storage.local.set({ last_error: { message: e.message, at: Date.now() } });
  } catch (err) {
    console.error('[GBF Roster] Could not store the error:', err.message);
  }
}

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

// ── Places and scans ───────────────────────────────────────────────────────
// A place is "inventory" or "stash:<id>". Items saved before places existed
// are inventory items.
function placeOf(item) {
  return item.place || 'inventory';
}

// Add or update captured items. `place` is null for pages that show owned items
// without saying where they are kept: those never change a known item's place.
function upsertItems(stored, incoming, place, now) {
  const items = [...stored];
  const index = new Map(items.map((item, i) => [item.instance_id, i]));
  let added = 0;

  incoming.forEach(item => {
    if (!item?.instance_id) return;
    const i = index.get(item.instance_id);
    if (i === undefined) {
      index.set(item.instance_id, items.length);
      items.push({ ...item, place: place || 'inventory', last_seen: now });
      added++;
    } else {
      // Upsert: patch stored item with any new fields, prioritising non-empty element
      items[i] = {
        ...items[i],
        ...item,
        element:   item.element || items[i].element,
        place:     place || placeOf(items[i]),
        last_seen: now,
      };
    }
  });

  return { items, added };
}

// The scan of one category and place after an unfiltered list page, or null
// when there is none. Page 1 starts a scan; the other pages may come in any
// order, as long as the list they belong to has not changed.
function advanceScan(previous, { current, last, count, sort }, ids, now) {
  let scan = previous && now - previous.start <= SCAN_TTL_MS ? previous : null;

  if (current === 1) {
    scan = { start: now, last, count, sort, pages: [], ids: [], completed_at: 0 };
  } else if (scan && (scan.last !== last || scan.count !== count || scan.sort !== sort)) {
    scan = null;
  }
  if (!scan) return null;

  return {
    ...scan,
    pages: [...new Set([...scan.pages, current])],
    ids:   scan.completed_at ? [] : [...new Set([...scan.ids, ...ids])],
  };
}

function hasSeenEverything({ last, count, pages, ids }) {
  if (!(last > 0) || !(count > 0)) return false;
  const pagesSeen = pages.filter(p => Number.isInteger(p) && p >= 1 && p <= last).length;
  return pagesSeen === last && ids.length >= count;
}

// Drop the items of one place that a complete scan did not find.
function pruneUnseen(items, place, scan) {
  const seen = new Set(scan.ids);
  return items.filter(item =>
    placeOf(item) !== place
    || seen.has(item.instance_id)
    || (item.last_seen || 0) >= scan.start
  );
}

// A page number or item total that can be trusted to decide a deletion.
function isCount(n) {
  return Number.isInteger(n) && n >= 0;
}

// ── Capture ────────────────────────────────────────────────────────────────
async function handleItems({ category, items, place = null, pagination, filtered }) {
  const res = await chrome.storage.local.get([category, 'scans', 'totals', 'session_added']);
  const now = Date.now();

  const merged = upsertItems(res[category] || [], items, place, now);
  let list = merged.items;
  const update = {
    last_updated:  now,
    last_error:    null,
    session_added: (res.session_added || 0) + merged.added,
  };

  // Only inventory and stash pages say anything about a whole list.
  if (place && pagination) {
    update[`pagination_${category}`] = { ...pagination, place, filtered: !!filtered };
  }

  // A filtered page covers a subset of the list, so it never touches the scan.
  if (place && pagination && !filtered) {
    const { current, last, count } = pagination;
    const key      = `${category}/${place}`;
    const scans    = { ...res.scans };
    const totals   = { ...res.totals, [category]: { ...res.totals?.[category] } };
    const readable = [current, last, count].every(isCount);
    if (readable) totals[category][place] = count;

    if (!readable) {
      // A page that cannot be compared with the scan ends it.
      delete scans[key];
    } else if (place !== 'inventory' && current === 1 && count === 0 && items.length === 0) {
      // A stash can be emptied by the game saying so; the inventory never is.
      list = list.filter(item => placeOf(item) !== place);
      delete scans[key];
    } else {
      const ids  = items.map(item => item?.instance_id).filter(Boolean);
      const scan = advanceScan(scans[key], pagination, ids, now);

      if (scan && !scan.completed_at && hasSeenEverything(scan)) {
        const before = list.length;
        list = pruneUnseen(list, place, scan);
        if (before > list.length) console.log(`[GBF Roster] Pruned ${before - list.length} ghost ${category}`);
        scan.completed_at = now;
        scan.ids = [];
        if (place === 'inventory') update[`last_full_sync_${category}`] = now;
      }

      if (scan) scans[key] = scan;
      else delete scans[key];
    }

    update.scans  = scans;
    update.totals = totals;
  }

  update[category] = list;
  await chrome.storage.local.set(update);
}

// ── Import ─────────────────────────────────────────────────────────────────
function hasId(item) {
  const id = item?.instance_id;
  return (typeof id === 'string' && id !== '') || Number.isFinite(id);
}

// Check an imported roster file. Returns the lists to merge, or why not.
function readImport(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'not a roster file' };
  const lists = {};

  for (const key of CATEGORIES) {
    const list = data[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) return { error: `"${key}" is not a list` };
    if (!list.every(hasId))   return { error: `an item in "${key}" has no ID` };

    lists[key] = list.map(item => ({
      ...item,
      instance_id: String(item.instance_id),
      place: typeof item.place === 'string' && PLACE_RE.test(item.place) ? item.place : 'inventory',
    }));
  }

  return { lists };
}

// Add the imported items whose ID is not there yet. Returns how many.
async function importRoster(lists) {
  const existing = await chrome.storage.local.get(CATEGORIES);
  const update   = { last_updated: Date.now(), last_error: null };
  let added = 0;

  Object.entries(lists).forEach(([key, list]) => {
    const items = [...(existing[key] || [])];
    const ids   = new Set(items.map(item => item.instance_id));
    list.forEach(item => {
      if (ids.has(item.instance_id)) return;
      ids.add(item.instance_id);
      items.push(item);
      added++;
    });
    update[key] = items;
  });

  await chrome.storage.local.set(update);
  return added;
}

async function clearStore() {
  await chrome.storage.local.set({
    characters:             [],
    weapons:                [],
    summons:                [],
    scans:                  {},
    totals:                 {},
    pagination_characters:  {},
    pagination_weapons:     {},
    pagination_summons:     {},
    last_full_sync_characters:   0,
    last_full_sync_weapons:      0,
    last_full_sync_summons:      0,
    last_updated:                Date.now(),
    last_error:                  null,
    session_added:               0,
  });
}
