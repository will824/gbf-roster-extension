// ── GBF Roster — Background Service Worker ──────────────────────────────────
// Responsibilities:
//   1. Open / focus the viewer tab when the extension icon is clicked
//   2. Be the only writer of the roster: captures, imports and clears go
//      through one queue
//   3. Track scans and remove stale items, including confirmed crate pickups
//   4. Keep the names of the stashes, apart from the roster
//   5. Fetch the gbf.wiki DB for the viewer, and refuse tables that would
//      empty the saved one
//
// Rule for everything here: keeping a stale item is acceptable, deleting an
// owned item is not.

'use strict';

const VIEWER_URL  = chrome.runtime.getURL('viewer/viewer.html');
const GAME_ORIGIN = 'https://game.granbluefantasy.jp';
const WIKI_ORIGIN = 'https://gbf.wiki';
const CATEGORIES  = ['characters', 'weapons', 'summons'];
const PLACE_RE    = /^(inventory|stash:[\w-]+)$/;
const CRATE_ID_RE = /^crate:\d{1,20}$/;
const PAGE_SIZE       = 20;    // inventory and stash lists
const CRATE_PAGE_SIZE = 10;
const MAX_PICKUP_IDS = 1000;
const MAX_STASHES = 100;
const MAX_STASH_NAME = 60;
const SCAN_TTL_MS = 60 * 60 * 1000;

// Fields of an imported item that must be numbers, and fields shown as text
const NUMBER_FIELDS = [
  'level', 'evolution', 'phase', 'quality', 'max_evo', 'release_max_evo',
  'arousal_level', 'arousal_max_level', 'arousal_form', 'arousal_battles_needed',
  'bonus_attack', 'bonus_hp', 'max_bullets', 'art_tier', 'style_variant',
  'active_style', 'last_seen',
];
const TEXT_FIELDS = [
  'element', 'rarity', 'skill_level', 'skill1', 'skill2', 'skill3', 'image_id',
  'image_id_2', 'group', 'sold_price', 'archaic', 'lb_class', 'arousal_form_name',
];

// What a new item gets for the fields its list does not give
const NEW_ITEM = {
  characters: {
    level: 0, evolution: 0, rarity: '', element: '', specialty: [], lb_class: '',
    arousal_level: 1, art_tier: 1, has_costume: false, style_variant: 0, active_style: 1,
    has_npcaugment: false, is_used: false, is_mypage: false, image_id_2: '',
  },
  weapons: {
    level: 0, evolution: 0, phase: 0, max_evo: 0, release_max_evo: 0, skill_level: '1',
    element: '', skill1: '', skill2: '', skill3: '', rarity: '', group: '', sold_price: '5000',
    archaic: '', no_item_uncap: false, is_arousal: false, arousal_unlocked: false,
    arousal_battles_needed: 0, arousal_level: 0, arousal_max_level: 0, arousal_form: 0,
    arousal_form_name: '', arousal_caution: false, bonus_attack: 0, bonus_hp: 0,
    is_odiant: false, max_bullets: 0, is_locked: false, is_used: false, augment: [],
  },
  summons: {
    level: 0, evolution: 0, phase: 0, quality: 0, element: '', rarity: '', max_evo: 0,
    release_max_evo: 0, sold_price: '5000', no_item_uncap: false, is_temporary: false,
    is_used: false, is_mypage: false, is_locked: false,
  },
};

// ── Values from a page, a file or the wiki ─────────────────────────────────────────
// Only a string or a finite number is turned into text or a number. Anything
// else can bring its own `toString`, which throws when the value is converted.
function isText(value) {
  return typeof value === 'string' || Number.isFinite(value);
}

// Instance and master IDs are text or whole numbers; blank ones and zero are
// not IDs. The content script goes by the same rule.
function isId(id) {
  return (typeof id === 'string' || (Number.isSafeInteger(id) && id > 0)) && /[^\s0]/.test(id);
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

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
      return enqueue(() => saveIfSyncing(msg, () => handleItems(msg)));

    case 'GBF_CRATE_RECEIVED':
      if (!isFromGame(sender) || !isValidPickup(msg)) return refused;
      return enqueue(() => saveIfSyncing(msg, () => handlePickup(msg.ids)));

    case 'GBF_STASHES':
      if (!isFromGame(sender) || !isValidStashes(msg)) return refused;
      return enqueue(() => saveIfSyncing(msg, () => saveStashes(msg.lists)));

    case 'GBF_SYNC':
      if (!isFromViewer(sender) || typeof msg.enabled !== 'boolean') return refused;
      return enqueue(() => switchSync(msg.enabled));

    case 'GBF_CLEAR':
      if (!isFromViewer(sender)) return refused;
      await enqueue(clearStore);
      return { ok: true };

    case 'GBF_IMPORT': {
      if (!isFromViewer(sender)) return refused;
      const { lists, skipped, ignored, error } = readImport(msg.data);
      if (error) return { ok: false, error };
      try {
        const counts = await enqueue(() => importRoster(lists));
        return { ok: true, ...counts, skipped, ignored };
      } catch (e) {
        return { ok: false, error: `could not save: ${e.message}` };
      }
    }

    case 'GBF_IMPORT_DB':
      if (!isFromViewer(sender)) return refused;
      return importDatabase(msg.data);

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

function isCratePlace(place) {
  return place === 'crate:list' || place === 'crate:term';
}

function hasCratePrefix(id) {
  return typeof id === 'string' && id.startsWith('crate:');
}

function isCrateId(id) {
  return typeof id === 'string' && CRATE_ID_RE.test(id);
}

function hasOnlyKeys(record, fields) {
  return isRecord(record) && Object.keys(record).every(key => fields.includes(key));
}

function isCrateItem({ instance_id, master_id, image_id, rarity, number }) {
  const isGameId = id => typeof id === 'string' && /^\d{1,20}$/.test(id);
  return isCrateId(instance_id) && isGameId(master_id) && isGameId(image_id)
    && typeof rarity === 'string' && /^[1-4]$/.test(rarity)
    && Number.isSafeInteger(number) && number > 0;
}

function isValidCapture(msg) {
  const { category, items, place, pagination, filtered } = msg;
  if (!CATEGORIES.includes(category) || !Array.isArray(items)) return false;
  if (!isCratePlace(place)) {
    return (place == null || (typeof place === 'string' && PLACE_RE.test(place)))
      && items.every(item => !hasCratePrefix(item?.instance_id));
  }

  if (category === 'characters' || items.length > CRATE_PAGE_SIZE
      || !hasOnlyKeys(msg, ['type', 'category', 'items', 'place', 'pagination', 'filtered', 'session'])
      || !items.every(item => hasOnlyKeys(item, ['instance_id', 'master_id', 'image_id', 'rarity', 'number'])
        && isCrateItem(item))) return false;

  // Mixed pages carry no pagination. Typed pages carry the shape needed by
  // the scan, with null for a count the parser could not read.
  if (pagination === undefined) return filtered === undefined && items.length > 0;
  const countOrNull = n => n === null || (Number.isSafeInteger(n) && n >= 0);
  return hasOnlyKeys(pagination, ['current', 'last', 'count', 'sort'])
    && Number.isSafeInteger(pagination.current) && pagination.current > 0
    && countOrNull(pagination.last) && countOrNull(pagination.count)
    && pagination.sort === 'crate' && typeof filtered === 'boolean';
}

function isValidPickup(msg) {
  const { ids } = msg;
  return hasOnlyKeys(msg, ['type', 'ids', 'session']) && Array.isArray(ids)
    && ids.length > 0 && ids.length <= MAX_PICKUP_IDS && ids.every(isCrateId);
}

function isValidStashes(msg) {
  return hasOnlyKeys(msg, ['type', 'lists', 'session']) && hasOnlyKeys(msg.lists, ['weapons', 'summons'])
    && Object.keys(msg.lists).length > 0
    && Object.values(msg.lists).every(list => Array.isArray(list) && list.length <= MAX_STASHES);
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

// Save roster data. A good save ends the error of an earlier one, and keeps room
// for the next: an error must fit in when the storage is exactly full. A save that
// needs that room itself gets it.
const ERROR_SPACE = ' '.repeat(400);

async function save(values) {
  const all = { ...values, last_updated: Date.now(), last_error: null };
  try {
    await chrome.storage.local.set({ ...all, error_space: ERROR_SPACE });
  } catch (e) {
    if (!/quota/i.test(e.message)) throw e;
    await chrome.storage.local.remove('error_space');
    await chrome.storage.local.set(all);
  }
  await chrome.storage.session.remove('save_error').catch(e => console.warn('[GBF Roster] Old error kept:', e.message));
}

// Shown by the viewer until the next good save. It goes to both storages: session
// storage has a limit of its own, local storage outlives the browser.
async function recordError(e) {
  console.error('[GBF Roster] Save failed:', e.message);
  const error = { message: String(e.message).slice(0, 200), at: Date.now() };
  const stored = await Promise.allSettled([
    chrome.storage.session.set({ save_error: error }),
    chrome.storage.local.set({ last_error: error, error_space: '' }),
  ]);
  stored.filter(s => s.reason).forEach(s => console.error('[GBF Roster] Could not store the error:', s.reason.message));
}

// Fetch a DB URL with no CORS restrictions (background service worker privilege)
async function fetchDB(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { table, skipped, reason } = readTable(await res.json());
    if (reason) throw new Error(`the wiki answer was refused: ${reason}`);
    return { ok: true, data: table, skipped };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// ── Database tables ────────────────────────────────────────────────────────
// A table is an array of rows, or an object keyed by ID. A row can be used
// when its ID is a positive whole number.
function isRowId(id) {
  return isText(id) && /^\d+$/.test(String(id).trim()) && Number(id) > 0;
}

// The fields of a row that hold text, a number, a list of those, or nothing
function cleanRow(row) {
  return Object.fromEntries(Object.entries(row).flatMap(([field, value]) => {
    if (Array.isArray(value)) return [[field, value.filter(isText)]];
    return value === null || isText(value) ? [[field, value]] : [];
  }));
}

// The table as it will be saved, without the rows that cannot be used, and how
// many those were; or why it must not replace the saved one.
function readTable(data) {
  if (!data || typeof data !== 'object') return { reason: 'it is not a table' };
  const keyed = !Array.isArray(data);
  const rows  = keyed ? Object.entries(data) : data.map(row => [row?.id, row]);
  if (!rows.length) return { reason: 'it has no rows' };

  // In an object a row can also be just the name
  const usable = rows.filter(([id, row]) => isRowId(id) && (isRecord(row) || (keyed && typeof row === 'string')));
  if (!usable.length) return { reason: 'no row has an ID' };

  const clean = row => typeof row === 'string' ? row : cleanRow(row);
  return {
    table: keyed
      ? Object.fromEntries(usable.map(([id, row]) => [id, clean(row)]))
      : usable.map(([, row]) => clean(row)),
    skipped: rows.length - usable.length,
  };
}

// Save the usable tables of a database file. A table the file does not have,
// or one that is refused, leaves the saved table as it is.
async function importDatabase(data) {
  const date     = data?.exported_at;
  const exported = date && isText(date) ? new Date(date).getTime() : NaN;
  const syncedAt = Number.isFinite(exported) ? exported : Date.now();
  const update   = {};
  const saved    = [];
  const refused  = [];
  let skipped = 0;

  for (const name of CATEGORIES) {
    if (data?.[name] === undefined) continue;
    const read = readTable(data[name]);
    if (read.reason) {
      refused.push({ table: name, reason: read.reason });
    } else {
      saved.push(name);
      skipped += read.skipped;
      update[`db_cache_${name}`] = { data: read.table, synced_at: syncedAt };
    }
  }
  if (!saved.length) return { ok: false, refused, error: 'nothing usable in this file' };

  try {
    await chrome.storage.local.set(update);
  } catch (e) {
    return { ok: false, refused, error: `could not save: ${e.message}` };
  }
  return { ok: true, saved, refused, skipped };
}

// ── Places and scans ───────────────────────────────────────────────────────
// Items saved before places existed belong to the inventory.
function placeOf(item) {
  return item.place || 'inventory';
}

// Two copies of one item: the later one counts, except where it says no more
// than a new item would. A copy that a list without a place added stands in the
// inventory, so any other place is the one that is known.
function mergeCopies(category, a, b) {
  const [older, newer] = (a.last_seen || 0) > (b.last_seen || 0) ? [b, a] : [a, b];
  const imageOnly = String(newer.master_id).split('_')[0] === String(newer.image_id);
  const saysNothing = (field, value) =>
    value === undefined || value === null || value === ''
    || JSON.stringify(value) === JSON.stringify(NEW_ITEM[category][field])
    || (imageOnly && (field === 'master_id' || field === 'image_id'));

  const merged = { ...older };
  for (const [field, value] of Object.entries(newer)) {
    if (merged[field] === undefined || !saysNothing(field, value)) merged[field] = value;
  }
  const place = [newer, older].map(placeOf).find(place => place !== 'inventory') || newer.place || older.place;
  return place ? { ...merged, place } : merged;
}

// Copies of one item have the same ID; a gift and an owned item never do.
function copyKey(item) {
  return `${isCratePlace(item.place)}/${item.instance_id}`;
}

// Whether these can be one item: an unknown master fits any other
function haveOneMaster(copies) {
  return new Set(copies.map(item => item.master_id).filter(isId).map(id => String(id).replace(/^0+/, ''))).size < 2;
}

// The saved items with their IDs as text, each item once. Earlier versions could
// save a number and its text as two items, or entries that are not items at all;
// a null would stop every later save. Copies with different masters stay as they
// are, because nothing tells which one is right.
function readSaved(category, saved) {
  const groups = new Map();
  (saved || []).filter(isRecord).forEach((item, i) => {
    const key = isId(item.instance_id) ? copyKey(item) : i;
    if (groups.has(key)) groups.get(key).push(item);
    else groups.set(key, [item]);
  });
  return [...groups.values()].flatMap(copies => {
    if (!isId(copies[0].instance_id) || !haveOneMaster(copies)) return copies;
    const item = copies.reduce((a, b) => mergeCopies(category, a, b));
    const instance_id = String(item.instance_id);
    return [item.instance_id === instance_id ? item : { ...item, instance_id }];
  });
}

// An item seen for the first time, or null when nothing says what it is. A weapon
// can show it by its image alone; its master ID replaces that one when it comes.
function newItem(category, item, place) {
  if (isCratePlace(place)) return item;
  const master_id = item.master_id ?? (category === 'weapons' ? item.image_id : undefined);
  if (!isId(master_id)) return null;
  return {
    ...NEW_ITEM[category],
    ...(category === 'weapons' && { image_id: master_id }),
    ...item,
    master_id,
  };
}

// Add or update captured items. An item has only the fields its page gave, and
// only those change on a known one. `place` is null for pages that show owned items
// without saying where they are kept: those never change a known item's place.
// `moved` has the places whose list an item was seen to leave or to join.
function upsertItems(category, stored, incoming, place, now) {
  const items = [...stored];
  const moved = new Set();
  const index = new Map();
  items.forEach((item, i) => {
    const id = String(item.instance_id);
    index.set(id, [...(index.get(id) || []), i]);
  });
  let added = 0;

  incoming.forEach(item => {
    const copies = index.get(item.instance_id) || [];
    // Of copies with different masters, only the row's own master says which it is
    if (copies.length > 1 && item.master_id === undefined) return;
    const i = copies.length > 1 ? copies.find(n => haveOneMaster([items[n], item])) : copies[0];
    // An older import could have an arbitrary ID in the inventory or a stash.
    if (i !== undefined && isCratePlace(place) && !isCratePlace(placeOf(items[i]))) return;
    if (i === undefined) {
      const fresh = newItem(category, item, place);
      if (!fresh) return;
      index.set(item.instance_id, [...copies, items.length]);
      items.push({ ...fresh, ...(place && { place }), last_seen: now });
      added++;
    } else {
      const from = placeOf(items[i]);
      if (place && place !== from) {
        moved.add(from);
        // An item without a place was perhaps in this one all the time
        if (items[i].place) moved.add(place);
      }
      items[i] = { ...items[i], ...item, ...(place && { place }), last_seen: now };
    }
  });

  return { items, added, moved };
}

// The scan of one category and place after an unfiltered list page, or null
// when there is none. Page 1 starts a scan; the other pages may come in any
// order, and again. `seen` keeps the IDs of each page and when it was seen.
//
// A page seen before with other IDs, or an ID known from another page, means
// that the list has changed, and nothing tells which of the older pages still
// hold: they all go, and only page 1 starts again at once.
function advanceScan(previous, { current, last, count, sort }, ids, now) {
  const same = previous && previous.last === last && previous.count === count && previous.sort === sort;

  // Only page 1 starts another scan after a complete one
  if (previous?.completed_at && current !== 1) {
    if (!same || now - previous.start > SCAN_TTL_MS) return null;
    return { ...previous, pages: [...new Set([...previous.pages, current])] };
  }

  // Versions before 1.3.0 did not keep the IDs by page: their open scans have no `seen`
  const known = same && !previous.completed_at ? Object.entries(previous.seen || {}) : [];
  const older = known.filter(([, page]) => now - page.at <= SCAN_TTL_MS);
  const on    = new Map(older.flatMap(([n, page]) => page.ids.map(id => [id, Number(n)])));
  const again = older.find(([n]) => Number(n) === current)?.[1];
  const changed = ids.some(id => on.has(id) && on.get(id) !== current)
    || (again && (again.ids.length !== ids.length || !ids.every(id => on.has(id))));

  const seen = { ...(changed ? {} : Object.fromEntries(older)), [current]: { at: now, ids } };
  if (!seen[1]) return null;

  return {
    start: Math.min(...Object.values(seen).map(page => page.at)),
    last, count, sort, seen,
    pages: Object.keys(seen).map(Number),
    completed_at: 0,
  };
}

// Every page seen, no ID on two of them, and as many IDs as the game counts
function hasSeenEverything({ last, count, seen }) {
  if (!(last > 0) || !(count > 0)) return false;
  for (let n = 1; n <= last; n++) if (!seen[n]) return false;
  const ids = seenIds(seen);
  return ids.length === count && new Set(ids).size === count;
}

function seenIds(seen) {
  return Object.values(seen).flatMap(page => page.ids);
}

// Drop the items of one place that a complete scan did not find.
function pruneUnseen(items, place, scan) {
  const seen = new Set(seenIds(scan.seen));
  return removeFrom(place, items, item => !seen.has(item.instance_id) && (item.last_seen || 0) < scan.start);
}

// Copies with different masters stay: their place and ID may belong to the other one.
function removeFrom(place, items, isGone = () => true) {
  const copies = new Map();
  items.forEach(item => copies.set(copyKey(item), (copies.get(copyKey(item)) || 0) + 1));
  const isDisputed = item => isId(item.instance_id) && copies.get(copyKey(item)) > 1;
  return items.filter(item => placeOf(item) !== place || !isGone(item) || isDisputed(item));
}

// A page number or item total that can be trusted to decide a deletion.
function isCount(n) {
  return Number.isInteger(n) && n >= 0;
}

// Whether the numbers of a list page fit each other and its rows. Any other
// page is no evidence, neither for a scan nor for an empty list.
function isConsistent(place, { current, last, count }, items) {
  if (![current, last, count].every(isCount)) return false;
  const crate = isCratePlace(place);
  if (count === 0) return current === 1 && items.length === 0 && (last === 0 || (last === 1 && !crate));

  const size = crate ? CRATE_PAGE_SIZE : PAGE_SIZE;
  if (last !== Math.ceil(count / size) || current < 1 || current > last) return false;
  const expected = Math.min(size, count - (current - 1) * size);
  return items.length === expected && new Set(items.map(item => item.instance_id)).size === expected;
}

function unknownCrateStats(item) {
  return { ...item, level: null, evolution: null, skill_level: null };
}

// ── Capture ────────────────────────────────────────────────────────────────
// Every pause and Resume stores a new `sync_session`, and a capture brings the
// one its request was sent in. A game page can learn of a pause late, or not at
// all, so the stored values decide, at the moment of saving. A page loaded before
// an update can still run the script of the earlier version: its captures bring no
// session, and defaults for whatever a row did not have, so they are refused too.
async function saveIfSyncing({ session }, save) {
  const { sync_enabled, sync_session = null } = await chrome.storage.local.get(['sync_enabled', 'sync_session']);
  if (sync_enabled === false || session !== sync_session) {
    return { ok: false, stale: true, error: 'Sync was paused after this request' };
  }
  await save();
  return { ok: true };
}

// Pause or Resume. Through the queue, so that no save that is under way ends after
// it, and without the open scans: pages from before a pause prove nothing after it.
// It must work with the storage full too, so it gives up what is not needed.
async function switchSync(enabled) {
  const { scans = {} } = await chrome.storage.local.get('scans');
  const finished = Object.entries(scans).filter(([, scan]) => scan.completed_at);
  const values = { sync_enabled: enabled, sync_session: crypto.randomUUID() };
  if (finished.length < Object.keys(scans).length) values.scans = Object.fromEntries(finished);
  try {
    await chrome.storage.local.set(values).catch(async () => {
      await chrome.storage.local.remove(['error_space', 'last_updated', ...CATEGORIES.map(k => `pagination_${k}`)]);
      await chrome.storage.local.set(values);
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };   // no roster data was lost: not a failed save
  }
}

// The queue orders pickup and page writes. Session storage keeps the IDs after
// the worker sleeps, for as long as a tab could still deliver an old response.
function pickupKey(id) {
  return `picked_up:${id}`;
}

async function handlePickup(ids) {
  const res = await chrome.storage.local.get(['weapons', 'summons', 'scans']);

  const received = new Set(ids);
  await chrome.storage.session.set(Object.fromEntries(ids.map(id => [pickupKey(id), true])));

  const update = {};
  const changed = [];
  let removed = 0;
  for (const category of ['weapons', 'summons']) {
    const items = readSaved(category, res[category]);
    const kept = items.filter(item => !isCratePlace(item.place) || !received.has(item.instance_id));
    if (kept.length === items.length) continue;
    update[category] = kept;
    changed.push(category);
    removed += items.length - kept.length;
  }

  // The gift left the crate and its item is in the inventory now: pages seen
  // before that do not describe these lists any more. A gift that was never
  // saved can be of either category.
  const lists = (removed < received.size ? ['weapons', 'summons'] : changed)
    .flatMap(category => ['inventory', 'crate:list', 'crate:term'].map(place => `${category}/${place}`));
  const scans = Object.entries(res.scans || {});
  const kept  = scans.filter(([key, scan]) => scan.completed_at || !lists.includes(key));
  if (kept.length < scans.length) update.scans = Object.fromEntries(kept);

  if (Object.keys(update).length) {
    await save(update);
  }
}

async function handleItems({ category, items, place = null, pagination, filtered }) {
  const crate = isCratePlace(place);
  const res = await chrome.storage.local.get([category, 'scans', 'totals']);
  if (crate) {
    const pickedUp = items.length ? await chrome.storage.session.get(items.map(item => pickupKey(item.instance_id))) : {};
    if (Object.keys(pickedUp).length) {
      items = items.filter(item => !pickedUp[pickupKey(item.instance_id)]);
      if (!items.length) return;
      // An old response can add its other gifts, but its count and page
      // coverage cannot describe the current crate.
      pagination = undefined;
    }
    items = items.map(unknownCrateStats);
  }
  // Without all of its rows a page can add items, but proves nothing
  const rows = items.filter(item => isId(item?.instance_id));
  if (rows.length < items.length && pagination) pagination = { ...pagination, last: null, count: null };
  items = rows.map(item => ({ ...item, instance_id: String(item.instance_id) }));

  const now = Date.now();

  const saved  = readSaved(category, res[category]);
  const merged = upsertItems(category, saved, items, place, now);
  let list = merged.items;
  const update = {};

  // An item that changed its place may have shifted the pages seen before, in
  // the list it left and in the one it joined
  const scans = { ...res.scans };
  for (const from of merged.moved) {
    const key = `${category}/${from}`;
    if (!scans[key] || scans[key].completed_at) continue;
    delete scans[key];
    update.scans = scans;
  }

  // Mixed crate pages and pages without a known place have no pagination.
  if (place && pagination) {
    update[`pagination_${category}`] = { ...pagination, place, filtered: !!filtered };
  }

  // A filtered page covers a subset of the list, so it never touches the scan.
  if (place && pagination && !filtered) {
    const { count } = pagination;
    const key      = `${category}/${place}`;
    const totals   = { ...res.totals, [category]: { ...res.totals?.[category] } };
    const consistent = isConsistent(place, pagination, items);
    if (consistent) totals[category][place] = count;

    if (!consistent) {
      // A page that cannot be compared with the scan ends it.
      delete scans[key];
    } else if (place !== 'inventory' && count === 0) {
      // A stash or crate category can be emptied by the game saying so.
      list = removeFrom(place, list);
      delete scans[key];
    } else {
      const ids  = items.map(item => item.instance_id);
      const scan = advanceScan(scans[key], pagination, ids, now);

      if (scan && !scan.completed_at && hasSeenEverything(scan)) {
        const before = list.length;
        list = pruneUnseen(list, place, scan);
        if (before > list.length) console.log(`[GBF Roster] Pruned ${before - list.length} ghost ${category}`);
        scan.completed_at = now;
        scan.seen = {};
        if (place === 'inventory') update[`last_full_sync_${category}`] = now;
      }

      if (scan) scans[key] = scan;
      else delete scans[key];
    }

    update.scans  = scans;
    update.totals = totals;
  }

  update[category] = list;
  await save(update);
  if (merged.added) await countSession(merged.added);
}

// ── Stash names ────────────────────────────────────────────────────────────
// What the game says about the stashes, by ID: their number on its screen, the
// player's name for them and how many items they hold. For display only: it never
// adds, moves or removes an item, and proves nothing about a list.
function readStash(entry, type) {
  if (!isRecord(entry) || (entry.type !== undefined && entry.type !== type)) return null;
  const whole = value => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  const [no, count] = [entry.no, entry.number].map(whole);
  if (!isId(entry.id) || !/^\d{1,20}$/.test(entry.id) || !isCount(no) || no < 1 || !isCount(count) || !isText(entry.name)) return null;
  const text = Array.from(String(entry.name).replace(/\s+/g, ' ').trim());
  const name = text.length > MAX_STASH_NAME ? `${text.slice(0, MAX_STASH_NAME - 1).join('')}…` : text.join('');
  return [String(entry.id), { no, name, count }];
}

// Each list replaces what is saved for its category. One without a single usable
// entry is no answer. Failing here loses no roster data: it is not a failed save.
async function saveStashes(lists) {
  const read = Object.entries(lists).flatMap(([category, list]) => {
    const entries = list.filter(entry => entry?.id !== 0 && entry?.id !== '0');   // the inventory
    const known   = entries.map(entry => readStash(entry, category.slice(0, -1))).filter(Boolean);
    return entries.length && !known.length ? [] : [[category, Object.fromEntries(known)]];
  });
  if (!read.length) return;
  try {
    const { stashes } = await chrome.storage.local.get('stashes');
    await chrome.storage.local.set({ stashes: { ...stashes, ...Object.fromEntries(read) } });
  } catch (e) {
    console.warn('[GBF Roster] Stash names not saved:', e.message);
  }
}

// ── Session count ──────────────────────────────────────────────────────────
// Items added since the browser started: session storage outlives a stop of the
// service worker and is emptied when the browser closes.
async function countSession(added) {
  try {
    const { session_added = 0 } = await chrome.storage.session.get('session_added');
    await chrome.storage.session.set({ session_added: session_added + added });
  } catch (e) {
    console.warn('[GBF Roster] Not counted:', e.message);   // the items are saved
  }
}

// Earlier versions kept the count in local storage, where it never reset
chrome.runtime.onInstalled.addListener(() => chrome.storage.local.remove('session_added'));

// ── Import ─────────────────────────────────────────────────────────────────
// The augments of an imported weapon, with an ID and a value that can be shown
function readAugment(augment) {
  if (!Array.isArray(augment)) return [];
  return augment.filter(isRecord).map(entry => {
    const clean = { ...entry };
    for (const field of ['skill_id', 'show_value']) {
      if (clean[field] != null && !isText(clean[field])) clean[field] = '';
    }
    return clean;
  });
}

// The item as it will be saved, or null when it cannot be used
function readItem(item, category) {
  if (!item || !isId(item.instance_id) || !isId(item.master_id)) return null;
  if (isCratePlace(item.place)) {
    if (category === 'characters' || !isCrateItem(item)) return null;
    const { instance_id, master_id, image_id, rarity, number, place, last_seen, element } = item;
    const clean = unknownCrateStats({ instance_id, master_id, image_id, rarity, number, place });
    if (Number.isFinite(last_seen)) clean.last_seen = last_seen;
    if (typeof element === 'string') clean.element = element;
    return clean;
  }
  if (hasCratePrefix(item.instance_id) || (typeof item.place === 'string' && item.place.startsWith('crate:'))) return null;

  const clean = {
    ...item,
    level:       item.level ?? 0,
    evolution:   item.evolution ?? 0,
    instance_id: String(item.instance_id),
    master_id:   String(item.master_id),
  };
  // Files from before places existed have none: nobody knows it until its list is seen
  if (typeof clean.place !== 'string' || !PLACE_RE.test(clean.place)) delete clean.place;
  for (const field of NUMBER_FIELDS) {
    if (!(field in clean)) continue;
    const n = isText(clean[field]) ? Number(clean[field]) : 0;
    clean[field] = Number.isFinite(n) ? n : 0;
  }
  for (const field of TEXT_FIELDS) {
    if (clean[field] != null && !isText(clean[field])) clean[field] = '';
  }
  if ('augment' in clean) clean.augment = readAugment(clean.augment);
  return clean;
}

// Check an imported roster file item by item. Returns the usable items of each
// list, how many were skipped and which lists were not lists, or why nothing
// can be used. Files from before the `type` field need one roster list.
function readImport(data) {
  const notRoster = { error: 'this is not a GBF Roster file' };
  if (!data || typeof data !== 'object' || Array.isArray(data)) return notRoster;
  if (data.type !== undefined ? data.type !== 'gbf_roster' : !CATEGORIES.some(key => Array.isArray(data[key]))) {
    return notRoster;
  }

  const lists   = {};
  const ignored = [];
  let skipped = 0;
  let usable  = 0;

  for (const key of CATEGORIES) {
    if (data[key] === undefined) continue;
    if (!Array.isArray(data[key])) {
      ignored.push(key);
      continue;
    }
    lists[key] = data[key].map(item => readItem(item, key)).filter(Boolean);
    skipped += data[key].length - lists[key].length;
    usable  += lists[key].length;
  }

  if (!usable) return { error: `nothing usable in this file${skipped ? ` (${skipped} items skipped)` : ''}` };
  return { lists, skipped, ignored };
}

// Add the imported items whose ID is not there yet. Items already saved stay as
// they are.
async function importRoster(lists) {
  const existing = await chrome.storage.local.get(CATEGORIES);
  const update   = {};
  let added = 0;
  let known = 0;

  Object.entries(lists).forEach(([key, list]) => {
    const items = readSaved(key, existing[key]);
    const ids   = new Set(items.map(item => item.instance_id).filter(isId).map(String));
    const before = items.length;
    list.forEach(item => {
      if (ids.has(item.instance_id)) {
        known++;
        return;
      }
      ids.add(item.instance_id);
      items.push(item);
    });
    if (items.length === before) return;
    added += items.length - before;
    update[key] = items;
  });

  if (added) await save(update);
  return { added, existing: known };
}

async function clearStore() {
  await save({
    characters:             [],
    weapons:                [],
    summons:                [],
    scans:                  {},
    totals:                 {},
    stashes:                {},
    pagination_characters:  {},
    pagination_weapons:     {},
    pagination_summons:     {},
    last_full_sync_characters:   0,
    last_full_sync_weapons:      0,
    last_full_sync_summons:      0,
  });
  await chrome.storage.session.set({ session_added: 0 });
}
