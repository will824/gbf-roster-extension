// ── GBF Roster Viewer — viewer.js ───────────────────────────────────────────
'use strict';

// ── DB URLs — swap these for your actual hosted URLs ──────────────────────
const DB_URLS = {
  characters: 'https://gbf.wiki/Special:CargoExport?tables=characters&fields=id,name,race,type,weapon,gender,rarity,element,_pageName&format=json&limit=10000',
  weapons: 'https://gbf.wiki/Special:CargoExport?tables=weapons&fields=id,name,series,type,element,rarity,_pageName&format=json&limit=10000',
  summons: 'https://gbf.wiki/Special:CargoExport?tables=summons&fields=id,name,series,element,rarity,link&format=json&limit=10000',
};

// ── State ──────────────────────────────────────────────────────────────────
const db     = { characters: {}, weapons: {}, summons: {} };
let roster      = { characters: [], weapons: [], summons: [] };
let paginations = { characters: {}, weapons: {}, summons: {} };
let scans       = {};     // "<category>/<place>" → scan, written by background.js
let totals      = {};     // category → place → items the game says are there
let stashes     = {};     // category → stash ID → { no, name, count }, as the game shows them
let saveErrors  = {};     // last failed save, until the next good one, from local and session storage
let activeTab    = 'characters';
let activeEl     = 'all';
let activeEvo    = 'all';
const activeExtra  = new Set();
const activePlaces = new Set();
const activeStashes = new Set();   // the pills under Stash, see stashKey()
let activeSeries = 'all';
let activeType   = 'all';
let activeRace   = 'all';
let activeWeapon = 'all';
let activeRarity = 'all';
let activeSort   = 'stars';   // 'stars' | 'level' | 'name' | 'id'
let searchQuery  = '';
let liveTimeout  = null;
let searchTimeout = null;
let redrawTimeout = null;
let redrawDeadline = 0;
const SEARCH_DELAY_MS = 150;    // after the last keystroke
const REDRAW_PAUSE_MS = 200;    // updates closer than this share one redraw
const REDRAW_LIMIT_MS = 1500;   // but none waits much longer than this

// Format a last-seen timestamp for the detail panel
function formatLastSeen(ts) {
  if (!ts) return '—';
  try {
    const d = new Date(Number(ts));
    return isNaN(d.getTime()) ? '—' : d.toLocaleString();
  } catch (_) { return '—'; }
}

// ── Saved values ───────────────────────────────────────────────────────────
// What is already saved may come from a file that was not fully checked, so it
// is read with the same rules background.js applies before saving.
function isText(value) {
  return typeof value === 'string' || Number.isFinite(value);
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isRowId(id) {
  return isText(id) && /^\d+$/.test(String(id).trim()) && Number(id) > 0;
}

// The page works on a copy of the saved items that holds plain values only; what
// is saved is not changed. An entry that is not an item is left out.
function readItems(list) {
  const shown = value => isText(value) ? value : '';
  return (Array.isArray(list) ? list : []).filter(isRecord).map(item => {
    const plain = Object.entries(item).filter(([, v]) => v === null || typeof v !== 'object');
    const copy  = { level: 0, evolution: 0, ...Object.fromEntries(plain) };
    if (Array.isArray(item.augment)) {
      copy.augment = item.augment.filter(isRecord)
        .map(a => ({ skill_id: shown(a.skill_id), show_value: shown(a.show_value) }));
    }
    if (typeof copy.place !== 'string') delete copy.place;
    if (isCratePlace(copy.place)) copy.level = copy.evolution = copy.skill_level = null;
    return copy;
  });
}

// ── Asset CDN ──────────────────────────────────────────────────────────────
const CDN = 'https://prd-game-a-granbluefantasy.akamaized.net/assets/img/sp/assets';
// An ID that could change the path or add a query gives no image
const assetId   = id => /^[\w-]+$/.test(String(id)) ? id : '';
const charImg   = (id, tier) => `${CDN}/npc/m/${assetId(id)}${tier===81?'_81':tier>=4?'_04':tier>=3?'_03':'_01'}.jpg`;
const weaponImg = id => `${CDN}/weapon/m/${assetId(id)}.jpg`;
const summonImg = id => `${CDN}/summon/m/${assetId(id)}.jpg`;

// ── DB caching ─────────────────────────────────────────────────────────────
// Each DB is stored in chrome.storage.local as:
//   db_cache_characters: { data: {...}, synced_at: <timestamp> }
// On boot we load from cache if available. User can force re-fetch per table.

const DB_CACHE_KEYS = {
  characters: 'db_cache_characters',
  weapons:    'db_cache_weapons',
  summons:    'db_cache_summons',
};

// Wiki values can hold HTML entities, some escaped twice. This returns the plain
// text, which is still only ever shown as text. `<` is escaped before parsing, so
// a tag stays readable instead of becoming an element of the (inert) document.
function plainText(value) {
  let text = String(value);
  for (let pass = 0; pass < 3 && text.includes('&'); pass++) {
    const html = `<!DOCTYPE html><body>${text.replace(/</g, '&lt;')}`;
    text = new DOMParser().parseFromString(html, 'text/html').body.textContent;
  }
  return text;
}

// A row as the page uses it: each field is text or a list of text. Nothing
// deeper is walked, so a nested value cannot overflow the stack.
function readRow(row) {
  return Object.fromEntries(Object.entries(row).flatMap(([field, value]) => {
    if (Array.isArray(value)) return [[field, value.filter(isText).map(plainText)]];
    return isText(value) ? [[field, plainText(value)]] : [];
  }));
}

// Index a table by ID. Rows that cannot be used are left out here too, because a
// table saved by an earlier version was not cleaned.
function ingestDBData(key, data) {
  db[key] = {};
  const keyed = !Array.isArray(data);
  const rows  = !data || typeof data !== 'object' ? []
    : keyed ? Object.entries(data) : data.map(row => [row?.id, row]);

  rows.forEach(([id, row]) => {
    if (!isRowId(id)) return;
    if (keyed && typeof row === 'string') row = { name: row };
    if (isRecord(row)) db[key][String(Number(id))] = readRow(row);
  });
  // Arcarum summons use a different ID in-game vs the wiki DB.
  // Observed offset: game_id = wiki_id + 77000, consistent across all known SSR entries.
  // Index each Arcarum row at its game ID too so all lookups (element, name, series) resolve.
  if (key === 'summons') {
    Object.entries(db.summons).forEach(([id, row]) => {
      if (row.series === 'arcarum') {
        const gameId = String(Number(id) + 77000);
        if (!db.summons[gameId]) db.summons[gameId] = row;
      }
    });
  }
}

// Use a saved table, unless it is the one in use already. The contents decide: a
// file keeps its date when it is edited. Storage sorts the fields of a row, so
// their order does not count.
const tableText = {};   // category → the table in use, as text
function useTable(key, data) {
  const text = JSON.stringify(data, (_, value) => isRecord(value)
    ? Object.fromEntries(Object.keys(value).sort().map(field => [field, value[field]])) : value);
  if (text === tableText[key]) return false;
  tableText[key] = text;
  ingestDBData(key, data);
  return true;
}

// For the export: the element of items that lack one, from the loaded DB. The
// items on the page keep what was saved with them, and getElement() looks the
// rest up each time, so that a new table takes effect.
function fillElements(key, items) {
  items.forEach(item => {
    if (isRecord(item) && !item.element) {
      const el = (dbField(key, item.master_id, 'element') || '').toLowerCase().trim();
      if (el) item.element = el;
    }
  });
}

// Redraw what depends on the roster or the DB
function redraw() {
  clearTimeout(redrawTimeout);
  redrawTimeout = null;
  rebuildDynamicFilters();
  render();
}

// Redraw once a burst of updates pauses. Near the deadline the timer is no longer
// restarted, so a steady stream cannot put the redraw off for ever. A timer and
// not requestAnimationFrame, which stops while the tab is in the background.
function scheduleRedraw() {
  if (redrawTimeout === null) redrawDeadline = Date.now() + REDRAW_LIMIT_MS;
  else if (Date.now() + REDRAW_PAUSE_MS > redrawDeadline) return;
  clearTimeout(redrawTimeout);
  redrawTimeout = setTimeout(redraw, REDRAW_PAUSE_MS);
}

// Load all DBs — from cache first, network only for tables not in the cache.
// The roster is already on screen, and each table is drawn as soon as it lands.
async function loadDB() {
  const cached  = await chrome.storage.local.get(Object.values(DB_CACHE_KEYS));
  const missing = [];

  Object.entries(DB_CACHE_KEYS).forEach(([key, cacheKey]) => {
    const entry = cached[cacheKey];
    if (entry?.data && Object.keys(entry.data).length > 0) {
      useTable(key, entry.data);
      console.log(`[DB] ${key}: loaded ${Object.keys(db[key]).length} entries from cache (synced ${formatAge(entry.synced_at)} ago)`);
    } else {
      missing.push(key);
    }
  });
  if (!missing.includes(activeTab)) redraw();
  updateSyncPanel();

  const errors = await Promise.all(missing.map(key => syncDB(key, DB_URLS[key], { silent: true })));
  const failed = missing.filter((_, i) => errors[i]);
  if (failed.length) {
    showStatus(`❌ Could not download the ${failed.join(', ')} database: ${errors.find(Boolean)} — open Database and click Sync to try again`, 'error', 15000);
  }
}

// Fetch a single DB via background service worker (bypasses CORS) and cache it
// Returns why it failed, or null. `silent` leaves the message to the caller.
async function syncDB(key, url, { silent = false } = {}) {
  const btn = document.getElementById(`sync-btn-${key}`);
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing…'; }

  try {
    // Ask background.js to do the fetch — it has no CORS restrictions
    const result = await askBackground({ type: 'FETCH_DB', url });
    if (!result.ok) throw new Error(result.error);

    const data = result.data;
    try {
      await chrome.storage.local.set({
        [DB_CACHE_KEYS[key]]: { data, synced_at: Date.now() },
      });
    } catch (e) {
      throw new Error(`could not save: ${e.message}`);
    }
    useTable(key, data);

    const loaded = `${Object.keys(db[key]).length} entries${skippedRows(result.skipped)}`;
    console.log(`[DB] ${key}: synced ${loaded}`);
    if (!silent) showStatus(`✅ ${capitalize(key)} DB synced — ${loaded}`, 'success');
    updateSyncPanel();
    if (key === activeTab) redraw();
    return null;
  } catch (e) {
    console.warn(`[DB] Failed to sync ${key}:`, e.message);
    const kept = Object.keys(db[key]).length ? ' — the saved table was kept' : '';
    if (!silent) showStatus(`❌ Failed to sync ${key} DB: ${e.message}${kept}`, 'error', 8000);
    return e.message;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Sync'; }
  }
}

// Update the sync panel timestamps
async function updateSyncPanel() {
  const cacheKeys = Object.values(DB_CACHE_KEYS);
  const cached    = await chrome.storage.local.get(cacheKeys);

  Object.entries(DB_CACHE_KEYS).forEach(([key, cacheKey]) => {
    const entry   = cached[cacheKey];
    const countEl = document.getElementById(`sync-count-${key}`);
    const ageEl   = document.getElementById(`sync-age-${key}`);
    const count   = Object.keys(db[key]).length;

    if (countEl) countEl.textContent = count > 0 ? `${count} entries` : 'Not loaded';
    if (ageEl)   ageEl.textContent   = entry?.synced_at ? `Last synced: ${formatAge(entry.synced_at)} ago` : 'Never synced';
  });
}

function formatAge(ts) {
  if (!ts) return '?';
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60)   return `${s}s`;
  if (s < 3600) return `${Math.floor(s/60)}m`;
  if (s < 86400) return `${Math.floor(s/3600)}h`;
  return `${Math.floor(s/86400)}d`;
}

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function skippedRows(n) { return n ? `, ${n} ${n === 1 ? 'row' : 'rows'} skipped` : ''; }

// ── DOM helper ─────────────────────────────────────────────────────────────
// Captured, imported and wiki values go in as text, never as HTML.
function makeEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ── DB lookup helpers ──────────────────────────────────────────────────────
function dbGet(type, master_id)   { return isRowId(master_id) ? db[type][String(Number(master_id))] || null : null; }
// A wiki value as text, or null. A table from a file can hold anything.
function dbField(type, id, field) {
  const value = dbGet(type, id)?.[field];
  return typeof value === 'string' && value ? value : null;
}
function dbList(type, id, field)  {
  return [].concat(dbGet(type, id)?.[field] || []).filter(v => typeof v === 'string' && v);
}
function getName(type, id)         { return dbField(type, id, 'name'); }
function getSeries(type, id)       { return dbField(type, id, 'series'); }
function getCharType(id)           { return dbField('characters', id, 'type'); }
function getCharRace(id)           { return dbList('characters', id, 'race'); }
function getCharWeapon(id)         { return dbList('characters', id, 'weapon'); }
function getWeaponType(id)         { return dbField('weapons', id, 'type'); }
const RARITY_NUM_TO_LABEL = { '4': 'SSR', '3': 'SR', '2': 'R', '1': 'N' };
function getRarity(type, id, item)  {
  return Object.hasOwn(RARITY_NUM_TO_LABEL, item?.rarity)
    ? RARITY_NUM_TO_LABEL[item.rarity]
    : dbField(type, id, 'rarity');
}
const ELEMENTS = ['fire', 'water', 'earth', 'wind', 'light', 'dark'];
const knownElement = value => {
  const element = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return ELEMENTS.includes(element) ? element : '';
};
// The element saved with the item, else the database's; '' when neither is one the
// page knows. Nothing else reaches a class name: "hidden" would pick up a style.
function getElement(type, item) {
  return knownElement(item.element) || knownElement(dbField(type, item.master_id, 'element'));
}
// Items saved by an earlier import can have a number, or nothing, as an ID
function idText(id)                { return String(id ?? ''); }

// ── Load roster from chrome.storage.local ─────────────────────────────────
let lastFullSyncs = { characters: 0, weapons: 0, summons: 0 };

async function loadFromStorage() {
  const res = await chrome.storage.local.get([
    'characters', 'weapons', 'summons',
    'pagination_characters', 'pagination_weapons', 'pagination_summons',
    'last_full_sync_characters', 'last_full_sync_weapons', 'last_full_sync_summons',
    'scans', 'totals', 'stashes', 'last_error', 'sync_enabled',
  ]);
  const session = await chrome.storage.session.get(['session_added', 'save_error']);
  scans     = res.scans  || {};
  totals    = res.totals || {};
  stashes   = res.stashes || {};
  saveErrors = { local: res.last_error, session: session.save_error };
  lastFullSyncs = {
    characters: res.last_full_sync_characters || 0,
    weapons:    res.last_full_sync_weapons    || 0,
    summons:    res.last_full_sync_summons    || 0,
  };
  roster = {
    characters: readItems(res.characters),
    weapons:    readItems(res.weapons),
    summons:    readItems(res.summons),
  };
  paginations = {
    characters: res.pagination_characters || {},
    weapons:    res.pagination_weapons    || {},
    summons:    res.pagination_summons    || {},
  };
  applySyncToggleUI(res.sync_enabled !== false);
  updateSaveError();
  updateSession(session.session_added);
  updateStats();
  showContent();
  redraw();
}

const hasRoster = () => Object.values(roster).some(items => items.length > 0);

// The roster, or the empty state while there is none
function showContent() {
  const hasData = hasRoster();
  document.getElementById('empty-state').style.display = hasData ? 'none' : '';
  document.getElementById('content').style.display     = hasData ? ''     : 'none';
  if (!hasData) closeDetail();
}

// ── Sync toggle ───────────────────────────────────────────────────────────
let syncOn = true;
function applySyncToggleUI(enabled) {
  syncOn = enabled;
  const btn   = document.getElementById('sync-toggle-btn');
  const label = document.getElementById('sync-toggle-label');
  document.getElementById('sync-icon-on').style.display  = enabled ? '' : 'none';
  document.getElementById('sync-icon-off').style.display = enabled ? 'none' : '';
  label.textContent = enabled ? 'Syncing' : 'Paused';
  btn.classList.toggle('paused', !enabled);
  document.getElementById('empty-syncing').classList.toggle('hidden', !enabled);
  document.getElementById('empty-paused').classList.toggle('hidden', enabled);
  // while paused, neither asks for anything to be opened in the game
  updatePageInfo();
  if (detail) fillDetailBody();
}

document.getElementById('sync-toggle-btn').addEventListener('click', async () => {
  const enabled = !syncOn;
  applySyncToggleUI(enabled);   // at once: background.js finishes the saves before it first
  const res = await askBackground({ type: 'GBF_SYNC', enabled });
  if (!res.ok) {
    applySyncToggleUI(!enabled);
    showStatus(`❌ Could not ${enabled ? 'resume' : 'pause'}: ${res.error}`, 'error', 8000);
    return;
  }
  showStatus(enabled ? '▶ Sync resumed — capturing game traffic' : '⏸ Sync paused — game traffic ignored', 'success');
});

// ── Live updates — listen to storage changes from content script ───────────
// Each change updates what it affects. Only roster items and scan data flash
// LIVE; the database tables are drawn by whoever saves them.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.session_added) updateSession(changes.session_added.newValue);
  const error = area === 'session' ? changes.save_error : changes.last_error;
  if (error) {
    saveErrors[area] = error.newValue;
    updateSaveError();
  }
  if (area !== 'local') return;

  if ('sync_enabled' in changes) {
    applySyncToggleUI(changes.sync_enabled.newValue !== false);
  }

  // a table synced or imported in another viewer page
  Object.entries(DB_CACHE_KEYS).forEach(([key, cacheKey]) => {
    const entry = changes[cacheKey]?.newValue;
    if (!entry?.data) return;
    if (useTable(key, entry.data) && key === activeTab) scheduleRedraw();
    updateSyncPanel();
  });

  if (changes.stashes) {
    stashes = changes.stashes.newValue || {};
    updatePageInfo();
    scheduleRedraw();
  }

  const categories = ['characters', 'weapons', 'summons'];
  const rosterKeys = categories.filter(k => changes[k]);
  const scanKeys   = ['scans', 'totals', ...categories.flatMap(k => [`pagination_${k}`, `last_full_sync_${k}`])];
  if (!rosterKeys.length && !scanKeys.some(k => changes[k])) return;

  // Flash live badge
  const badge = document.getElementById('live-badge');
  badge.classList.add('active');
  clearTimeout(liveTimeout);
  liveTimeout = setTimeout(() => badge.classList.remove('active'), 3000);

  if (changes.scans)  scans  = changes.scans.newValue  || {};
  if (changes.totals) totals = changes.totals.newValue || {};
  categories.forEach(k => {
    const pages    = changes[`pagination_${k}`];
    const fullSync = changes[`last_full_sync_${k}`];
    if (pages)    paginations[k]   = pages.newValue    || {};
    if (fullSync) lastFullSyncs[k] = fullSync.newValue || 0;
  });

  rosterKeys.forEach(k => { roster[k] = readItems(changes[k].newValue); });
  if (rosterKeys.length) {
    showContent();
    updateStats();
  } else {
    updatePageInfo();
  }
  // The list shows one category only; a change to another one leaves it as it is
  if (rosterKeys.includes(activeTab)) scheduleRedraw();
});

// ── Places and scan status ─────────────────────────────────────────────────
const SCAN_TTL_MS = 60 * 60 * 1000;   // same as background.js

function placeOf(item)     { return item.place || 'inventory'; }
function isStashed(item)   { return placeOf(item).startsWith('stash:'); }
function isCratePlace(place) { return place === 'crate:list' || place === 'crate:term'; }
function crateLabel(place) { return place === 'crate:term' ? 'Crate (time-limited)' : 'Crate'; }

function placeCategory(item) {
  if (isStashed(item)) return 'stash';
  if (placeOf(item).startsWith('crate')) return 'crate';
  return 'inventory';
}

// What the game's stash screen says about a stash, or null while it was never opened
function stashInfo(category, place) {
  const id = place.slice('stash:'.length);
  return stashes[category] && Object.hasOwn(stashes[category], id) ? stashes[category][id] : null;
}

// The player's own name for a stash; the game calls the others "Weapon Stash"
function stashName(category, { name }) {
  return name.toLowerCase() === `${category.slice(0, -1)} stash` ? '' : name;
}

// The internal ID in `place` means nothing to a player, so it is never shown
function stashLabel(category, place, { named = false } = {}) {
  const info = stashInfo(category, place);
  if (!info) return 'Stash';
  const name = named && stashName(category, info);
  return `Stash ${info.no}${name ? ` · ${name}` : ''}`;
}

// How far the current scan of one place of a category is
function scanState(category, place) {
  const scan = scans[`${category}/${place}`];
  if (scan?.completed_at) return { state: 'complete' };
  // An open scan of an earlier version has no `seen`: background.js cannot continue it
  const pages = Object.values(scan?.seen || {});
  if (pages.length && Date.now() - scan.start > SCAN_TTL_MS) return { state: 'expired' };
  if (pages.length && pages.length < scan.last) {
    return { state: 'running', seen: pages.length, last: scan.last, at: Math.max(...pages.map(page => page.at)) };
  }
  return { state: 'none' };
}

const PLACE_ORDER = ['inventory', 'crate:list', 'crate:term'];   // then the stashes, by number

// The lists of a category there is something to say about. The game's count of a
// stash only tells that there is something to open: it is never compared with the
// saved items, and it is older than the list of a stash that was seen empty.
function listsOf(category) {
  const saved = {};
  (roster[category] || []).forEach(i => { saved[placeOf(i)] = (saved[placeOf(i)] || 0) + 1; });
  const places = new Set([
    ...Object.keys(saved),
    ...Object.keys(totals[category] || {}),
    ...Object.keys(scans).filter(k => k.startsWith(`${category}/`)).map(k => k.slice(category.length + 1)),
    ...Object.keys(stashes[category] || {}).map(id => `stash:${id}`),
  ]);
  const rank = place => PLACE_ORDER.includes(place) ? PLACE_ORDER.indexOf(place) : PLACE_ORDER.length;
  const number = place => stashInfo(category, place)?.no ?? Infinity;

  return [...places].sort((a, b) => rank(a) - rank(b) || number(a) - number(b) || a.localeCompare(b)).flatMap(place => {
    const total = totals[category]?.[place];
    const stash = place.startsWith('stash:');
    const count = (stash && stashInfo(category, place)?.count) || 0;
    const scan  = scanState(category, place);
    if (stash && total === 0 && !saved[place] && scan.state !== 'running') return [];
    const opened = saved[place] || total !== undefined || scans[`${category}/${place}`];
    if (!saved[place] && !total && !count && !scans[`${category}/${place}`]) return [];
    return [{
      place, stash, count, ...scan,
      state: opened ? scan.state : 'unopened',
      label: stash ? stashLabel(category, place) : isCratePlace(place) ? crateLabel(place) : 'Inventory',
      named: stash ? stashLabel(category, place, { named: true }) : isCratePlace(place) ? crateLabel(place) : 'Inventory',
      surplus: total === undefined ? 0 : Math.max(0, (saved[place] || 0) - total),
    }];
  });
}

const countItems = n => `${n} ${n === 1 ? 'item' : 'items'}`;

// While paused nothing is asked of the player: nothing would be saved
function scanText({ state, seen, last, count }) {
  switch (state) {
    case 'complete': return syncOn ? '✓ All captured — scroll again for new items' : '✓ All captured';
    case 'running':  return syncOn ? `${seen} of ${last} pages — scroll to load remaining` : `${seen} of ${last} pages`;
    case 'expired':  return syncOn ? 'Scan expired — open page 1 to start again' : 'Scan expired';
    case 'unopened': return `${countItems(count)}, not opened yet`;
    default:         return syncOn ? 'Open page 1 and go through every page' : 'Not fully scanned';
  }
}

// The total alone never deletes anything: it only says a scan is worth it
function surplusText(lists) {
  const n = lists.reduce((sum, list) => sum + list.surplus, 0);
  return `${n} saved ${n === 1 ? 'item' : 'items'} may no longer exist${lists.length > 1 ? ` (${lists.length} lists)` : ''}`
    + (syncOn ? ' - scan all pages to clean up' : '');
}

// "Inventory, Crate, 6 stashes"
function listNames(lists) {
  const boxes = lists.filter(list => list.stash);
  const known = boxes.length === 1 && boxes[0].label !== 'Stash';
  return [
    ...lists.filter(list => !list.stash).map(list => list.label),
    ...(known ? [boxes[0].label] : boxes.length ? [`${boxes.length} ${boxes.length === 1 ? 'stash' : 'stashes'}`] : []),
  ].join(', ');
}

// The text of the line that opens the details, or '' when they would add nothing
function summaryText(lists, running) {
  if (!syncOn) return 'Paused: nothing is being saved';
  const waiting = lists.filter(list => !['complete', 'running'].includes(list.state));
  if (waiting.length) return `Not fully scanned yet: ${listNames(waiting)}`;
  const complete = lists.filter(list => list.state === 'complete' && list.place !== 'inventory');
  if (complete.length) return `Fully scanned: ${listNames(complete)}`;
  return running.length > 1 ? 'All scans' : '';
}

// Two lines above the cards, whatever there is to say: a long text is cut short,
// and is whole in its tooltip and in the details
function updatePageInfo() {
  const show = (id, text) => {
    const el = document.getElementById(id);
    el.textContent = el.title = text;
    el.classList.toggle('hidden', !text);
  };
  const lists   = listsOf(activeTab);
  // without a roster only if there is something to say, such as a stash to open
  document.getElementById('section-header').classList.toggle('hidden', !hasRoster() && !lists.length);
  const running = lists.filter(list => list.state === 'running' && syncOn).sort((a, b) => b.at - a.at);
  const surplus = lists.filter(list => list.surplus);

  const inventory = lists.find(list => list.place === 'inventory');
  show('page-info', inventory?.state === 'complete' ? scanText(inventory) : '');
  const lastSync = lastFullSyncs[activeTab];
  show('last-full-sync', lastSync ? `Last full sync: ${formatLastSeen(lastSync)}` : '');

  const [only] = surplus;
  show('scan-warning', !only ? ''
    : `⚠ ${surplus.length > 1 || only.place === 'inventory' ? '' : `${only.label}: `}${surplusText(surplus)}`);
  // the scan that went on last; the others are in the details
  const [latest] = running;
  document.getElementById('scan-running').classList.toggle('hidden', !latest);
  show('scan-running-place', latest ? latest.named : '');
  show('scan-running-pages', latest
    ? `: ${latest.seen} of ${latest.last} pages${running.length > 1 ? ` (+${running.length - 1} more)` : ''}` : '');
  show('scan-filtered', paginations[activeTab]?.filtered && syncOn
    ? 'The last page captured was filtered — it does not count towards a scan' : '');

  const summary = summaryText(lists, running);
  show('scan-summary-text', summary);
  scanSummary.classList.toggle('hidden', !summary);
  scanSummary.disabled = !lists.length;   // paused, with nothing to add
  if (!summary || !lists.length) setScanDetails(false);

  const rows = lists.map(list => {
    const row = makeEl('div', `scan-row ${list.state}`);
    row.append(makeEl('b', '', `${list.named}: `), makeEl('span', '', scanText(list)));
    if (list.surplus) row.appendChild(makeEl('span', 'surplus', ` · ⚠ ${surplusText([list])}`));
    return row;
  });
  if (syncOn && lists.some(list => list.stash && list.label === 'Stash')) rows.push(makeEl('div', 'scan-row', STASHES_HINT));
  // left alone while it says the same, so that it keeps its scroll position
  const details = document.getElementById('scan-details');
  if (rows.map(row => row.textContent).join('') !== details.textContent) details.replaceChildren(...rows);
}

const STASHES_HINT = 'Open the stash screen in the game once to see the numbers and names of your stashes.';

// ── Scan details ───────────────────────────────────────────────────────────
// They open over the cards, which stay where they are
const scanSummary = document.getElementById('scan-summary');
const isScanOpen  = () => scanSummary.getAttribute('aria-expanded') === 'true';
function setScanDetails(open) {
  document.getElementById('scan-details').classList.toggle('hidden', !open);
  scanSummary.setAttribute('aria-expanded', String(open));
}
scanSummary.addEventListener('click', () => setScanDetails(!isScanOpen()));
document.addEventListener('click', e => {
  if (isScanOpen() && !scanSummary.contains(e.target) && !document.getElementById('scan-details').contains(e.target)) setScanDetails(false);
});

function updateSaveError() {
  const bar = document.getElementById('save-error');
  const lastError = saveErrors.local || saveErrors.session;
  bar.classList.toggle('hidden', !lastError);
  bar.textContent = lastError
    ? `⚠ Last save failed (${formatLastSeen(lastError.at)}): ${lastError.message} — browse that page again, or repeat the import, to retry`
    : '';
}

function updateSession(added = 0) {
  document.getElementById('session-stat').style.display = added > 0 ? '' : 'none';
  document.getElementById('stat-session').textContent = `+${added}`;
}

function updateStats() {
  document.getElementById('stat-chars').textContent   = roster.characters.length;
  document.getElementById('stat-weapons').textContent = roster.weapons.length;
  document.getElementById('stat-summons').textContent = roster.summons.length;

  updatePageInfo();
}

// ── Tabs ────────────────────────────────────────────────────────────────────
function setPillPressed(pill, pressed) {
  pill.classList.toggle('active', pressed);
  pill.setAttribute('aria-pressed', String(pressed));
}

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => setPillPressed(b, b === btn));
    closeDetail();   // the panel shows an item of the tab being left
    activeTab = btn.dataset.tab;
    activeEl = activeEvo = activeSeries = activeType = activeRace = activeWeapon = activeRarity = 'all';
    activeSort = 'stars';
    activeExtra.clear();
    activePlaces.clear();
    document.querySelectorAll('[data-el]').forEach(p => setPillPressed(p, p.dataset.el === 'all'));
    document.querySelectorAll('[data-extra]').forEach(p => setPillPressed(p, false));
    document.getElementById('evo-select').value = 'all';
    document.getElementById('sort-select').value = 'stars';
    redraw();
  });
});

// ── Element pills ──────────────────────────────────────────────────────────
document.getElementById('element-filters').addEventListener('click', e => {
  const pill = e.target.closest('[data-el]');
  if (!pill) return;
  activeEl = pill.dataset.el;
  document.querySelectorAll('[data-el]').forEach(p => setPillPressed(p, p.dataset.el === activeEl));
  render();
});

// ── Evo dropdown ───────────────────────────────────────────────────────────
document.getElementById('evo-select').addEventListener('change', e => {
  activeEvo = e.target.value;
  render();
});

// ── Extra pills ────────────────────────────────────────────────────────────
document.getElementById('extra-filters').addEventListener('click', e => {
  const pill = e.target.closest('[data-extra]');
  if (!pill) return;
  const key = pill.dataset.extra;
  if (activeExtra.has(key)) activeExtra.delete(key);
  else activeExtra.add(key);
  setPillPressed(pill, activeExtra.has(key));
  render();
});

// ── Place pills ────────────────────────────────────────────────────────────
const placeFilters = document.getElementById('place-filters');
placeFilters.addEventListener('click', e => {
  const pill = e.target.closest('[data-place]');
  if (!pill) return;
  const place = pill.dataset.place;
  if (activePlaces.has(place)) activePlaces.delete(place);
  else activePlaces.add(place);
  setPillPressed(pill, activePlaces.has(place));
  rebuildStashFilters();
  render();
});

// Shown if there is something to choose: two places, or two stashes
function rebuildPlaceFilters(items) {
  const available = new Set(items.map(placeCategory));
  const hidden = available.size < 2 && stashKeys(items).length < 2;
  placeFilters.classList.toggle('hidden', hidden);
  if (hidden) activePlaces.clear();
  placeFilters.querySelectorAll('[data-place]').forEach(pill => {
    const place = pill.dataset.place;
    const hasItems = available.has(place);
    if (!hasItems) activePlaces.delete(place);
    pill.classList.toggle('hidden', !hasItems);
    setPillPressed(pill, activePlaces.has(place));
  });
  rebuildStashFilters();
}

// ── Stash pills ────────────────────────────────────────────────────────────
// While Stash is on: one pill for each stash of the tab that holds items, in the
// order of the game's screen. Those without a known number share the last one.
const stashFilters = document.getElementById('stash-filters');
stashFilters.addEventListener('click', e => {
  const pill = e.target.closest('[data-stash]');
  if (!pill) return;
  const key = pill.dataset.stash;
  if (activeStashes.has(key)) activeStashes.delete(key);
  else activeStashes.add(key);
  setPillPressed(pill, activeStashes.has(key));
  render();
});

const OTHER_STASHES = 'other';
function stashKey(item) { return stashInfo(activeTab, placeOf(item)) ? placeOf(item) : OTHER_STASHES; }
function stashNumber(key) { return stashInfo(activeTab, key)?.no ?? Infinity; }
function byStashNumber(a, b) { return stashNumber(a) - stashNumber(b) || a.localeCompare(b); }

function stashKeys(items) {
  const found = [...new Set(items.filter(isStashed).map(stashKey))].sort(byStashNumber);
  return found[0] === OTHER_STASHES ? [] : found;   // with no number known there is nothing to choose
}

function rebuildStashFilters() {
  const keys = activePlaces.has('stash') ? stashKeys(roster[activeTab] || []) : [];
  activeStashes.forEach(key => { if (!keys.includes(key)) activeStashes.delete(key); });

  const focused = stashFilters.contains?.(document.activeElement) && document.activeElement.dataset.stash;
  const pills = keys.map(key => {
    const other = key === OTHER_STASHES;
    const label = other ? 'Other' : stashLabel(activeTab, key, { named: true });
    const pill  = makeEl('button', 'pill', label.replace(/^Stash /, ''));
    pill.title  = other ? 'Stashes whose number is not known yet' : label;   // a long name is cut short
    pill.setAttribute('aria-label', other ? 'Other stashes' : label);
    pill.dataset.stash = key;
    setPillPressed(pill, activeStashes.has(key));
    return pill;
  });
  stashFilters.replaceChildren(...pills);
  stashFilters.classList.toggle('hidden', !pills.length);
  if (focused) pills.find(pill => pill.dataset.stash === focused)?.focus({ preventScroll: true });
}

// ── Dynamic selects ────────────────────────────────────────────────────────
document.getElementById('series-select').addEventListener('change',      e => { activeSeries = e.target.value; render(); });
document.getElementById('type-select').addEventListener('change',        e => { activeType   = e.target.value; render(); });
document.getElementById('char-type-select').addEventListener('change',   e => { activeType   = e.target.value; render(); });
document.getElementById('char-race-select').addEventListener('change',   e => { activeRace   = e.target.value; render(); });
document.getElementById('char-weapon-select').addEventListener('change', e => { activeWeapon = e.target.value; render(); });
document.getElementById('rarity-select').addEventListener('change',      e => { activeRarity = e.target.value; render(); });
document.getElementById('sort-select').addEventListener('change',        e => { activeSort   = e.target.value; render(); });
document.getElementById('sync-btn-characters').addEventListener('click', () => syncDB('characters', DB_URLS.characters));
document.getElementById('sync-btn-weapons').addEventListener('click',    () => syncDB('weapons',    DB_URLS.weapons));
document.getElementById('sync-btn-summons').addEventListener('click',    () => syncDB('summons',    DB_URLS.summons));

// ── Size toggle ─────────────────────────────────────────────────────────────
let activeSize = 'full';
['full', 'compact'].forEach(size => {
  document.getElementById(`size-${size}`).addEventListener('click', () => {
    activeSize = size;
    ['full', 'compact'].forEach(s => setPillPressed(document.getElementById(`size-${s}`), s === size));
    render();
  });
});

// ── Search ─────────────────────────────────────────────────────────────────
document.getElementById('search').addEventListener('input', e => {
  searchQuery = e.target.value.trim().toLowerCase();
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(render, SEARCH_DELAY_MS);
});

// ── Sidebar ────────────────────────────────────────────────────────────────
// Shown or hidden, there is one set of controls: those the top bar also needs are
// moved into it, so there are no copies to keep in step.
// The choice is kept in the page's localStorage, not in chrome.storage: it is not
// roster data, so it redraws nothing and is not exported.
const SIDEBAR_KEY = 'sidebar_hidden';
const MOVED_CONTROLS = {
  toggle: 'sidebar-btn', tabs: 'tab-group', elements: 'element-filters',
  search: 'search-wrap', sort: 'sort-select', size: 'size-toggle', stashes: 'stash-filters',
};

function readSidebarChoice() {
  try { return localStorage.getItem(SIDEBAR_KEY) === 'yes'; } catch (_) { return false; }
}
function saveSidebarChoice() {
  try { localStorage.setItem(SIDEBAR_KEY, sidebarHidden ? 'yes' : 'no'); } catch (_) { /* not remembered */ }
}
let sidebarHidden = readSidebarChoice();

function applySidebar() {
  const home = sidebarHidden ? 'bar' : 'home';
  Object.entries(MOVED_CONTROLS).forEach(([slot, id]) => {
    document.getElementById(`${home}-${slot}`).appendChild(document.getElementById(id));
  });
  document.getElementById('sidebar').classList.toggle('hidden', sidebarHidden);
  document.getElementById('topbar').classList.toggle('hidden', !sidebarHidden);
  document.getElementById('sidebar-btn').setAttribute('aria-expanded', String(!sidebarHidden));
  updateFilterSummary();
}

// What only the sidebar can set, in words. Element, search and sort stay in
// sight in the top bar, so they are not listed.
function sidebarFilters() {
  return [
    ...[activeType, activeRace, activeWeapon, activeSeries].filter(v => v !== 'all'),
    ...(activeEvo !== 'all' ? [`${activeEvo}★`] : []),
    ...(activeRarity !== 'all' ? [activeRarity] : []),
    ...(activeExtra.has('used') ? ['In use'] : []),
    ...(activeExtra.has('ring') ? ['Ring'] : []),
    ...['inventory', 'stash', 'crate'].filter(place => activePlaces.has(place))
      .map(place => place === 'stash' ? chosenStashes() : capitalize(place)),
  ];
}
function chosenStashes() {
  const chosen = [...activeStashes].sort(byStashNumber)
    .map(key => key === OTHER_STASHES ? 'other' : stashNumber(key));
  return chosen.length ? `Stash ${chosen.join(', ')}` : 'Stash';
}

// The button's label, the line under the top bar, and the menus that are filtering
function updateFilterSummary() {
  const names = sidebarFilters();
  document.getElementById('sidebar-btn-label').textContent =
    !sidebarHidden ? 'Hide filters' : names.length ? `Filters (${names.length})` : 'Filters';
  const line = document.getElementById('filtered-line');
  line.textContent = names.length ? `Filtered by: ${names.join(' · ')}` : '';
  line.classList.toggle('hidden', !sidebarHidden || !names.length);
  [['evo-select', activeEvo], ['rarity-select', activeRarity], ['series-select', activeSeries],
   ['type-select', activeType], ['char-type-select', activeType], ['char-race-select', activeRace],
   ['char-weapon-select', activeWeapon]]
    .forEach(([id, value]) => document.getElementById(id).classList.toggle('on', value !== 'all'));
}

document.getElementById('sidebar-btn').addEventListener('click', () => {
  sidebarHidden = !sidebarHidden;
  keepInPlace(firstVisibleCard(), applySidebar);
  saveSidebarChoice();
  // Moving a button takes the focus from it
  document.getElementById('sidebar-btn').focus({ preventScroll: true });
});
applySidebar();

// ── Keeping the place in a long list ───────────────────────────────────────
// Opening the detail panel or hiding the sidebar changes how many cards fit in a
// row. `anchor` is kept where it was on screen.
function keepInPlace(anchor, change) {
  const top = anchor?.getBoundingClientRect?.().top;
  change();
  if (top === undefined || !anchor.isConnected) return;
  window.scrollBy(0, anchor.getBoundingClientRect().top - top);
}

const STICKY_HEIGHT = 120;   // header and top bar
function inView(card) {
  const box = card.getBoundingClientRect?.();
  return !!box && box.bottom > STICKY_HEIGHT && box.top < window.innerHeight;
}
// Where the list begins to show: the filter bar takes up to three rows, or is not there
function stickyEdge() {
  return Math.max(...[document.querySelector('header'), document.getElementById('topbar')]
    .map(element => element.getBoundingClientRect?.().bottom || 0));
}
// Enough of the card to see the mark around it
function showsFocus(card) {
  const box = card.getBoundingClientRect?.();
  const middle = box && (box.top + box.bottom) / 2;
  return middle > stickyEdge() && middle < window.innerHeight;
}
// At the top of the page there is no place to lose
function firstVisibleCard() {
  if (typeof window === 'undefined' || !window.scrollY) return null;
  return Array.from(document.getElementById('grid').children).find(inView) || null;
}

// ── Database panel ─────────────────────────────────────────────────────────
const dbButton = document.getElementById('db-btn');
const dbPanel  = document.getElementById('sync-panel');
const isDbOpen = () => dbButton.getAttribute('aria-expanded') === 'true';
function setDbPanel(open) {
  dbPanel.classList.toggle('hidden', !open);
  dbButton.setAttribute('aria-expanded', String(open));
}
dbButton.addEventListener('click', () => setDbPanel(!isDbOpen()));
document.addEventListener('click', e => {
  if (isDbOpen() && !dbPanel.contains(e.target) && !dbButton.contains(e.target)) setDbPanel(false);
});

// ── Dynamic filter dropdowns ───────────────────────────────────────────────
// Fill a filter menu and return its value: the chosen one while that option
// exists, else 'all', so that the menu and the filter always agree.
function buildSelect(id, opts, activeVal, placeholder) {
  const sel = document.getElementById(id);
  sel.replaceChildren(new Option(placeholder, 'all'), ...opts.map(o => new Option(o, o)));
  sel.value = opts.includes(activeVal) ? activeVal : 'all';
  return sel.value;
}
function collectUnique(items, fn) {
  const s = new Set();
  items.forEach(i => { const v = fn(i); if (Array.isArray(v)) v.forEach(x => s.add(x)); else if (v) s.add(v); });
  return [...s].sort();
}

function rebuildDynamicFilters() {
  const items = roster[activeTab] || [];
  const isChar    = activeTab === 'characters';
  const isWeapon  = activeTab === 'weapons';

  document.getElementById('char-type-wrap').style.display   = isChar ? '' : 'none';
  document.getElementById('char-race-wrap').style.display   = isChar ? '' : 'none';
  document.getElementById('char-weapon-wrap').style.display = isChar ? '' : 'none';
  document.getElementById('ring-filter').style.display      = isChar ? '' : 'none';
  document.getElementById('more-title').textContent =
    isChar ? 'Type, race, speciality' : isWeapon ? 'Type and series' : 'Series';

  if (isChar) {
    activeType   = buildSelect('char-type-select',   collectUnique(items, i => getCharType(i.master_id)),   activeType,   'All Types');
    activeRace   = buildSelect('char-race-select',   collectUnique(items, i => getCharRace(i.master_id)),   activeRace,   'All Races');
    activeWeapon = buildSelect('char-weapon-select', collectUnique(items, i => getCharWeapon(i.master_id)), activeWeapon, 'All Weapon Specialities');
  }

  document.getElementById('type-filter-wrap').style.display = isWeapon ? '' : 'none';
  if (isWeapon) {
    const opts = collectUnique(items, i => getWeaponType(i.image_id || i.master_id));
    activeType = buildSelect('type-select', opts, activeType, 'All Types');
  }

  document.getElementById('series-filter-wrap').style.display = isChar ? 'none' : '';
  const seriesOpts = isChar ? [] : collectUnique(items, i => getSeries(activeTab, i.master_id));
  activeSeries = buildSelect('series-select', seriesOpts, activeSeries, 'All Series');
  rebuildPlaceFilters(isChar ? [] : items);

  // Rarity — all tabs; read from DB label with fallback to item's own numeric rarity field
  const rarityOrder = ['SSR', 'SR', 'R', 'N'];
  const rarityOpts  = rarityOrder.filter(r =>
    items.some(i => getRarity(activeTab, i.master_id, i) === r)
  );
  activeRarity = buildSelect('rarity-select', rarityOpts, activeRarity, 'All Rarities');
}

// ── Render ─────────────────────────────────────────────────────────────────
// Where the focus is among the cards, which a redraw replaces
function heldFocus() {
  const focus = document.activeElement;
  let at = Array.from(document.getElementById('grid').children).indexOf(focus);
  // in a panel that is about to close because its item is gone: the list takes it
  if (at < 0 && detail && !sameItem(roster[detail.type], detail.item)
      && document.getElementById('detail-panel').contains(focus)) at = shownItems.indexOf(detail.item);
  return at < 0 ? null : { at, item: shownItems[at] };
}

// On the same item's card, or on the one now standing where it was
function restoreFocus({ at, item }) {
  const same  = sameItem(shownItems, item);
  const index = same ? shownItems.indexOf(same) : Math.min(at, shownItems.length - 1);
  document.getElementById('grid').children[index]?.focus({ preventScroll: true });
}

function render() {
  clearTimeout(searchTimeout);   // this draw already uses what was typed
  updateFilterSummary();         // every change of a filter ends here
  const held = heldFocus();
  refreshDetail();               // and every change of the roster or the database
  const grid       = document.getElementById('grid');
  const countLabel = document.getElementById('count-label');
  document.getElementById('section-label').textContent = activeTab.charAt(0).toUpperCase() + activeTab.slice(1);
  grid.className = 'grid'
    + (activeTab === 'weapons' ? ' weapons' : '')
    + (activeSize === 'compact' ? ' compact' : '');

  let items = roster[activeTab] || [];
  // Items with unknown element (no DB match) pass through all element filters
  // so they're never silently hidden. Only items with a KNOWN different element are excluded.
  if (activeEl !== 'all')    items = items.filter(i => { const el = getElement(activeTab, i); return !el || el === activeEl; });
  if (activeEvo !== 'all')   items = items.filter(i => String(i.evolution) === activeEvo);
  if (activeExtra.has('used')) items = items.filter(i => i.is_used);
  if (activeExtra.has('ring')) items = items.filter(i => i.has_npcaugment);
  if (activePlaces.size) items = items.filter(i => activePlaces.has(placeCategory(i)));
  if (activeStashes.size) items = items.filter(i => !isStashed(i) || activeStashes.has(stashKey(i)));
  if (activeSeries !== 'all') items = items.filter(i => getSeries(activeTab, i.master_id) === activeSeries);

  if (activeTab === 'characters') {
    if (activeType   !== 'all') items = items.filter(i => getCharType(i.master_id) === activeType);
    if (activeRace   !== 'all') items = items.filter(i => getCharRace(i.master_id).includes(activeRace));
    if (activeWeapon !== 'all') items = items.filter(i => getCharWeapon(i.master_id).includes(activeWeapon));
  }
  if (activeTab === 'weapons' && activeType !== 'all') {
    items = items.filter(i => getWeaponType(i.image_id || i.master_id) === activeType);
  }

  if (searchQuery) {
    items = items.filter(i => {
      const name = getName(activeTab, i.master_id) || '';
      return name.toLowerCase().includes(searchQuery)
          || idText(i.master_id).toLowerCase().includes(searchQuery)
          || idText(i.instance_id).toLowerCase().includes(searchQuery);
    });
  }

  if (activeRarity !== 'all') {
    items = items.filter(i => getRarity(activeTab, i.master_id, i) === activeRarity);
  }

  // Sort
  items = [...items].sort((a, b) => {
    const knownStatsFirst = Number(isCratePlace(a.place)) - Number(isCratePlace(b.place));
    switch (activeSort) {
      case 'name': {
        const na = getName(activeTab, a.master_id) || idText(a.master_id);
        const nb = getName(activeTab, b.master_id) || idText(b.master_id);
        return na.localeCompare(nb);
      }
      case 'id':
        return idText(a.master_id).localeCompare(idText(b.master_id));
      case 'level':
        return knownStatsFirst || b.level - a.level || b.evolution - a.evolution;
      case 'stars':
      default:
        return knownStatsFirst || b.evolution - a.evolution || b.level - a.level;
    }
  });
  countLabel.textContent = `${items.length} shown`;

  updatePageInfo();
  shownItems = items;

  if (!items.length) {
    grid.replaceChildren(makeEl('div', 'grid-none', 'No items match the current filters.'));
    return;
  }

  grid.replaceChildren();
  items.forEach(item => grid.appendChild(makeCard(item, activeTab)));
  if (held) restoreFocus(held);
}

// ── Card ───────────────────────────────────────────────────────────────────
// The gem of an element from getElement(), or nothing for an unknown one
function makeGem(element) {
  if (!element) return null;
  const gem = makeEl('span', `gem ${element}`);
  gem.title = capitalize(element);
  return gem;
}

// Where an item is kept, as a label; the inventory has none
function placeTag(type, item) {
  if (isStashed(item)) return makeEl('span', 'tag stash', stashLabel(type, item.place));
  if (!isCratePlace(item.place)) return null;
  return makeEl('span', 'tag crate', item.number > 1 ? `Crate ×${item.number}` : 'Crate');
}
const useTag = item => item.is_used ? makeEl('span', 'tag used', 'In use') : null;

// appendChild for a list in which some entries are missing
function appendAll(parent, ...nodes) {
  nodes.forEach(node => { if (node) parent.appendChild(node); });
  return parent;
}

let detail = null;      // what the detail panel shows: { type, item, src }
let shownItems = [];    // the items of the cards, in the order of the cards

// The entry of `list` for the same item, which a change may have read anew
function sameItem(list, item) {
  if (list.includes(item)) return item;
  const id = idText(item.instance_id);
  // without an instance ID, only the master ID tells entries apart
  const found = list.filter(i => idText(i.instance_id) === id && (id !== '' || i.master_id === item.master_id));
  return found.find(i => i.master_id === item.master_id) || found[0] || null;
}

function imageSrc(type, item) {
  if (type === 'characters') return charImg(item.master_id, item.art_tier);
  if (type === 'weapons') return weaponImg(item.image_id || item.master_id);
  return summonImg(isCratePlace(item.place) ? item.image_id || item.master_id : item.master_id);
}

function makeCard(item, type) {
  const element = getElement(type, item);
  // a button, so that Tab reaches it and Enter and Space open it
  const card = makeEl('button', `card ${element}`);
  card.setAttribute('type', 'button');
  if (detail?.item === item) card.classList.add('selected');
  const crate = isCratePlace(item.place);
  // repeat() throws on a negative count, so an odd uncap must not reach it
  const evoNum = Math.min(6, Math.max(0, Math.trunc(item.evolution) || 0));

  const pic = makeEl('div', 'card-pic');
  const img = document.createElement('img');
  img.className = 'card-img';
  img.loading = 'lazy';   // before src, or the request has already started
  img.src = imageSrc(type, item);
  img.alt = getName(type, item.master_id) || item.master_id;
  img.onerror = function () {
    this.style.display = 'none';
    // the game's picture shows the element itself; without it, our gem does
    const label = makeEl('span', 'fallback-name', getName(type, item.master_id) || item.master_id);
    label.title = label.textContent;   // two lines at most
    const fb = appendAll(makeEl('div', 'card-img-fallback'), makeGem(element), label);
    pic.insertBefore(fb, pic.firstChild);
  };
  pic.appendChild(img);
  const labels = [useTag(item), placeTag(type, item)].filter(Boolean);
  if (labels.length) pic.appendChild(appendAll(makeEl('div', 'card-tags'), ...labels));
  card.appendChild(pic);

  const info    = makeEl('div', 'card-info');
  const name    = getName(type, item.master_id);
  const charType = type === 'characters' ? getCharType(item.master_id) : null;
  const series  = getSeries(type, item.master_id);

  if (name) {
    const label = makeEl('div', 'card-name', name);
    label.title = name;   // a long name is cut short on the card
    info.appendChild(label);
  }

  const kind = makeEl('div', 'card-line');
  const group = makeEl('span', 'card-series', charType || series || '');
  group.title = charType || series || '';
  kind.appendChild(group);
  // a weapon's phase is one of its badges; the others have it here only
  const phase = item.phase && type !== 'weapons' ? ' · P' + item.phase : '';
  kind.appendChild(crate
    ? makeEl('span', 'card-level none', 'No level yet')
    : makeEl('span', 'card-level', `Lv ${item.level}${phase}`));
  info.appendChild(kind);

  const marks = makeEl('div', 'card-line marks');
  if (!crate) {
    const evoClass = evoNum >= 6 ? 'evo6' : evoNum >= 5 ? 'evo5' : 'evo4';
    const stars = makeEl('span', `card-evo ${evoClass}`, '★'.repeat(evoNum));
    stars.appendChild(makeEl('i', '', '☆'.repeat(6 - evoNum)));
    marks.appendChild(stars);
  }

  const badges = makeEl('div', 'card-badges');
  const badge  = (kind, text) => badges.appendChild(makeEl('span', `badge ${kind}`, text));
  if (type === 'characters') {
    if (item.has_npcaugment)    badge('ring', 'Ring');
    if (item.arousal_level > 1) badge('arousal', `T${item.arousal_level}`);
    if (item.is_mypage)         badge('mypage', 'Party');
  }
  if (type === 'weapons') {
    if (item.phase > 0)           badge('phase', `P${item.phase}`);
    if (item.arousal_level > 0)   badge('arousal', `A${item.arousal_level}`);
    if (item.bonus_attack > 0)    badge('augment', `+${item.bonus_attack}ATK`);
    if (item.augment?.length > 0) badge('augment', 'AUG');
  }
  if (type === 'summons') {
    if (item.quality > 0) badge('quality', `Q${item.quality}`);
    if (item.is_mypage)   badge('mypage', 'Main');
  }
  marks.appendChild(badges);
  info.appendChild(marks);
  card.appendChild(info);
  // what a screen reader says: the name, and what tells copies apart
  card.setAttribute('aria-label', [
    name || item.master_id,
    element,
    crate ? 'no level yet' : `level ${item.level}`,
    !crate && `${evoNum} stars`,
    phase && `phase ${item.phase}`,
    item.is_used && 'in use',
    isStashed(item) && stashLabel(type, item.place).toLowerCase(),
    crate && crateLabel(item.place),
    crate && item.number > 1 && `quantity ${item.number}`,
    ...Array.from(badges.children, node => node.textContent),
  ].filter(Boolean).join(', '));
  // a click made with the keyboard has no click count
  card.addEventListener('click', e => showDetail(item, type, card, e.detail === 0));
  return card;
}

// ── Detail panel ───────────────────────────────────────────────────────────
function showDetail(item, type, card, byKeyboard) {
  // The panel stands beside the list, which stays in use: the next card clicked
  // takes it over
  detail = { type, item };
  keepInPlace(card, () => {
    document.querySelector('.card.selected')?.classList.remove('selected');
    card.classList.add('selected');
    document.getElementById('detail-panel').classList.add('open');
    document.getElementById('app').classList.add('detail-open');
  });
  fillDetail();
  document.getElementById('detail-scroll').scrollTop = 0;
  // From its card, Tab would have to pass every later one to reach the panel
  if (byKeyboard) document.getElementById('detail-close').focus({ preventScroll: true });
}

// Show the item as it is now, or close the panel if it is gone
function refreshDetail() {
  if (!detail) return;
  const item = sameItem(roster[detail.type], detail.item);
  if (!item) { closeDetail(); return; }
  detail.item = item;
  fillDetail();
}

function fillDetail() {
  fillDetailPicture();
  fillDetailBody();
}

function fillDetailPicture() {
  const { type, item } = detail;
  const src  = imageSrc(type, item);
  const name = getName(type, item.master_id) || item.master_id;
  const img  = document.getElementById('detail-img');
  const wrap = img.parentElement;
  const fallback = wrap.querySelector('.card-img-fallback');
  // An image that fails to load gives way to the name, as on the cards
  img.onerror = () => {
    img.style.display = 'none';
    wrap.prepend(makeEl('div', 'card-img-fallback', name));
  };
  // the same picture stays, loaded or failed, so that a refresh does not flash
  if (detail.src === src) {
    if (fallback) fallback.textContent = name;
    return;
  }
  detail.src = src;
  fallback?.remove();
  img.style.display = '';
  img.src = src;
}

const STASH_HINT = 'Open the stash screen in the game once to see its number and name.';
function fillDetailBody() {
  const { type, item } = detail;
  const element = getElement(type, item);
  const name    = getName(type, item.master_id);
  const series  = getSeries(type, item.master_id);
  const wtype   = type === 'weapons'    ? getWeaponType(item.image_id || item.master_id) : null;
  const ctype   = type === 'characters' ? getCharType(item.master_id)   : null;
  const crace   = type === 'characters' ? getCharRace(item.master_id)   : [];
  const cweapon = type === 'characters' ? getCharWeapon(item.master_id) : [];

  let rows = [];
  if (isCratePlace(item.place)) {
    rows = [
      ['Location',    crateLabel(item.place)],
      ['Master ID',   item.master_id],
      ['Series',      series || '—'],
      ['Instance ID', item.instance_id],
    ];
    if (wtype) rows.push(['Type', wtype]);
    if (item.number > 1) rows.push(['Quantity', item.number]);
  } else if (type === 'characters') {
    rows = [
      ['Master ID',   item.master_id],
      ['Element',     element || item.element],
      ['Uncap',       `${item.evolution}★`],
      ['Level',       item.level],
      ['Type',        ctype || '—'],
      ['Race',        crace.length  ? crace.join(', ')  : '—'],
      ['Weapon Speciality', cweapon.length ? cweapon.join(', ') : '—'],
      ['Arousal',     item.arousal_level > 0 ? `Level ${item.arousal_level}` : '—'],
      ['Ring',        item.has_npcaugment ? '✓' : '—'],
      ['In Use',      item.is_used ? '✓' : '—'],
      ['Instance ID', item.instance_id],
    ];
  } else if (type === 'weapons') {
    rows = [
      ['Master ID',   item.master_id],
      ['Element',     element || item.element],
      ['Uncap',       `${item.evolution}★`],
      ['Level',       item.level],
      ['Phase',       item.phase || 0],
      ['Skill Lv',    item.skill_level],
      ['Series',      series || groupName(item.group)],
      ['Type',        wtype || '—'],
      ['Arousal',     item.arousal_level > 0 ? `Lv ${item.arousal_level}/${item.arousal_max_level} (${item.arousal_form_name||'?'})` : '—'],
      ['Bonus ATK',   item.bonus_attack || 0],
      ['Bonus HP',    item.bonus_hp || 0],
      ['In Use',      item.is_used ? '✓' : '—'],
      ['Instance ID', item.instance_id],
    ];
  } else {
    rows = [
      ['Master ID',   item.master_id],
      ['Element',     element || item.element],
      ['Uncap',       `${item.evolution}★`],
      ['Level',       item.level],
      ['Phase',       item.phase || 0],
      ['Quality',     item.quality || 0],
      ['Series',      series || '—'],
      ['Main/Sub',    item.is_mypage ? '✓' : '—'],
      ['In Use',      item.is_used ? '✓' : '—'],
      ['Premium',     item.sold_price == 0 ? '✓' : '—'],
      ['Instance ID', item.instance_id],
    ];
  }

  if (isStashed(item)) rows.push(['Location', stashLabel(type, item.place, { named: true }), syncOn && !stashInfo(type, item.place) && STASH_HINT]);
  rows.push(['Last Synced', formatLastSeen(item.last_seen)]);

  const wikiSlug = type === 'summons'
    ? dbField('summons', item.master_id, 'link')
    : (dbField(type, item.master_id, '_pageName') || (name ? name.replace(/ /g, '_') : null));
  // encodeURIComponent throws on a lone surrogate, which a file can hold
  const wikiUrl  = wikiSlug ? `https://gbf.wiki/${encodeURIComponent(wikiSlug.toWellFormed())}` : null;

  const body = makeEl('div');
  body.appendChild(makeEl('div', 'detail-id', type.slice(0, -1).toUpperCase()));
  if (name) body.appendChild(makeEl('div', 'detail-name', name));
  const elementLine = appendAll(makeEl('div', `detail-element ${element}`),
    makeGem(element), makeEl('span', 'element-name', element || item.element || '—'), useTag(item), placeTag(type, item));
  body.appendChild(elementLine);
  if (wikiUrl) {
    const link = makeEl('a', 'wiki-link', 'Wiki Page ↗');
    link.href = wikiUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    elementLine.appendChild(link);
  }

  const addRow = (label, value) => {
    const row = makeEl('div', 'detail-row');
    const val = makeEl('span', 'value', value);
    row.append(makeEl('span', 'label', label), val);
    body.appendChild(row);
    return val;
  };
  rows.forEach(([label, value, hint]) => {
    addRow(label, value);
    if (hint) body.appendChild(makeEl('div', 'detail-hint', hint));
  });
  if (type === 'weapons' && item.skill1) {
    [item.skill1, item.skill2, item.skill3].forEach((skill, i) => {
      if (skill) addRow(`Skill ${i + 1}`, skill).className = 'value skill';
    });
  }
  if (type === 'weapons' && Array.isArray(item.augment) && item.augment.length) {
    const list = makeEl('div', 'augment-list');
    item.augment.forEach(a => list.appendChild(makeEl('div', '', `Skill ${a?.skill_id} ${a?.show_value}`)));
    body.appendChild(list);
  }
  replaceDetailBody(body);
}

// An unchanged panel is left alone, so that a selection in it survives a capture
function replaceDetailBody(next) {
  const body = document.getElementById('detail-body');
  const link = body.querySelector('.wiki-link');
  if (next.textContent === body.textContent && next.querySelector('.wiki-link')?.href === link?.href) return;
  const hadFocus = !!link && document.activeElement === link;
  body.replaceChildren(...next.childNodes);
  if (hadFocus) body.querySelector('.wiki-link')?.focus({ preventScroll: true });
}

document.getElementById('detail-close').addEventListener('click', dismissDetail);
// Escape closes what is on top
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!isDbOpen()) {
    if (isScanOpen()) setScanDetails(false);
    else dismissDetail();
    return;
  }
  const inside = dbPanel.contains(document.activeElement);
  setDbPanel(false);
  if (inside) dbButton.focus();
});
// ✕ and Escape: the focus returns to the card of the item shown, or to one on screen
// when the list was scrolled away from it, unless the user is busy in another control
function dismissDetail() {
  if (!detail) return;
  const grid  = document.getElementById('grid');
  const focus = document.activeElement;
  const from  = focus === document.body || grid.contains(focus)
    || document.getElementById('detail-panel').contains(focus);
  const at = shownItems.indexOf(sameItem(shownItems, detail.item));
  closeDetail();
  if (!from) return;
  const cards = Array.from(grid.children);
  (cards[at] && showsFocus(cards[at]) ? cards[at] : cards.find(showsFocus) || cards[at])?.focus({ preventScroll: true });
}

function closeDetail() {
  if (!detail) return;
  detail = null;
  const card = document.querySelector('.card.selected');
  keepInPlace(card && inView(card) ? card : firstVisibleCard(), () => {
    card?.classList.remove('selected');
    document.getElementById('detail-panel').classList.remove('open');
    document.getElementById('app').classList.remove('detail-open');
  });
}

// ── Import / Export / Clear ────────────────────────────────────────────────

function downloadJSON(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// Smart import — detects file type from the `type` field and routes accordingly
document.getElementById('import-btn').addEventListener('click', () => {
  document.getElementById('import-input').click();
});

document.getElementById('import-input').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = '';

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (err) {
    showStatus(`❌ Import failed: ${err.name === 'SyntaxError' ? 'the file is not valid JSON' : 'the file could not be read'}`, 'error', 8000);
    return;
  }
  if (data?.type === 'gbf_database') await importDatabase(data);
  else await importRoster(data);
});

// background.js does the merge, so an import cannot overwrite a capture
async function importRoster(data) {
  const res = await askBackground({ type: 'GBF_IMPORT', data });
  if (!res.ok) {
    showStatus(`❌ Import failed: ${res.error}`, 'error', 8000);
    return;
  }
  const ignored = res.ignored.map(key => ` — "${key}" is not a list and was ignored`).join('');
  showStatus(`✅ Roster imported — ${res.added} added, ${res.existing} already there, ${res.skipped} skipped${ignored}`, 'success', 8000);
}

// Send a message to background.js; a missing answer counts as a failure
async function askBackground(msg) {
  try {
    return await chrome.runtime.sendMessage(msg) || { ok: false, error: 'no answer' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// background.js checks and saves the tables; only the saved ones are loaded here
async function importDatabase(data) {
  const res     = await askBackground({ type: 'GBF_IMPORT_DB', data });
  const refused = (res.refused || []).map(r => `${r.table} (${r.reason})`).join(', ');
  const note    = refused ? ` — refused, saved table kept: ${refused}` : '';
  if (!res.ok) {
    showStatus(`❌ Database import failed: ${res.error}${note}`, 'error', 8000);
    return;
  }

  const tables = await chrome.storage.local.get(res.saved.map(key => DB_CACHE_KEYS[key]));
  let total = 0;
  res.saved.forEach(key => {
    const entry = tables[DB_CACHE_KEYS[key]];
    useTable(key, entry?.data ?? data[key]);
    total += Object.keys(db[key]).length;
  });
  updateSyncPanel();
  if (res.saved.includes(activeTab)) redraw();
  showStatus(`✅ Database imported — ${total} total entries loaded${skippedRows(res.skipped)}${note}`, refused ? 'error' : 'success', 8000);
}

// Export roster
document.getElementById('export-btn').addEventListener('click', async () => {
  const res = await chrome.storage.local.get(['characters', 'weapons', 'summons']);
  ['characters', 'weapons', 'summons'].forEach(k => fillElements(k, res[k] || []));
  downloadJSON({
    type:        'gbf_roster',
    exported_at: new Date().toISOString(),
    characters:  res.characters || [],
    weapons:     res.weapons    || [],
    summons:     res.summons    || [],
  }, `gbf_roster_${new Date().toISOString().slice(0,10)}.json`);
  showStatus('✅ Roster exported', 'success');
});

// Export database (all 3 DBs as one file)
document.getElementById('export-db-btn').addEventListener('click', async () => {
  const cacheKeys = Object.values(DB_CACHE_KEYS);
  const cached    = await chrome.storage.local.get(cacheKeys);

  // A table never synced is left out: an import would report an empty one as refused
  const tables = Object.entries(DB_CACHE_KEYS)
    .map(([key, cacheKey]) => [key, cached[cacheKey]?.data])
    .filter(([, data]) => data && Object.keys(data).length);
  if (!tables.length) {
    showStatus('❌ No database loaded — sync at least one DB first', 'error');
    return;
  }

  const payload = {
    type:        'gbf_database',
    exported_at: new Date().toISOString(),
    ...Object.fromEntries(tables),
  };

  downloadJSON(payload, `gbf_database_${new Date().toISOString().slice(0,10)}.json`);
  showStatus('✅ Database exported', 'success');
});

// Clear roster only
document.getElementById('clear-btn').addEventListener('click', async () => {
  if (!confirm('Clear all captured roster data? This cannot be undone.')) return;
  const res = await askBackground({ type: 'GBF_CLEAR' });
  if (res.ok) showStatus('🗑 Roster cleared', 'success');
  else        showStatus(`❌ Clear failed: ${res.error}`, 'error');
});

// ── Status bar ─────────────────────────────────────────────────────────────
let statusTimeout;
function showStatus(msg, type = 'success', ms = 4000) {
  const bar = document.getElementById('status-bar');
  const txt = document.getElementById('status-text');
  bar.className = `status-bar ${type}`;
  txt.textContent = msg;
  clearTimeout(statusTimeout);
  statusTimeout = setTimeout(() => { bar.className = 'status-bar hidden'; }, ms);
}

// ── Group name fallback (weapons without DB) ───────────────────────────────
function groupName(g) {
  const map = {
    '2':'M2 Alt','3':'Seraphic','6':'M2','7':'Ultima','9':'Class',
    '10':'Revans','11':'M1 Variant','12':'M1 Variant','13':'SP Limit',
    '14':'Proven/Evoker','16':'Hollowsky','17':'Genesis','18':'Cosmos',
    '19':'Special Primal','20':'Revans Alt','22':'Diaspora','23':'Evoker',
    '24':'UBaha','25':'Celestial','26':'Special','28':'Sephira'
  };
  return Object.hasOwn(map, g) ? map[g] : (g ? `Group ${g}` : '—');
}

// ── Boot ───────────────────────────────────────────────────────────────────
// The saved roster first: a first DB download can take long, or fail.
(async () => {
  await loadFromStorage();
  await loadDB();
})();
