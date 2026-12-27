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
let activeTab    = 'characters';
let activeEl     = 'all';
let activeEvo    = 'all';
let activeExtra  = new Set();
let activeSeries = 'all';
let activeType   = 'all';
let activeRace   = 'all';
let activeWeapon = 'all';
let activeRarity = 'all';
let activeSort   = 'stars';   // 'stars' | 'level' | 'name' | 'id'
let searchQuery  = '';
let liveTimeout  = null;

// Format a last-seen timestamp for the detail panel
function formatLastSeen(ts) {
  if (!ts) return '—';
  try {
    const d = new Date(Number(ts));
    return isNaN(d.getTime()) ? '—' : d.toLocaleString();
  } catch (_) { return '—'; }
}

// ── Asset CDN ──────────────────────────────────────────────────────────────
const CDN = 'https://prd-game-a-granbluefantasy.akamaized.net/assets/img/sp/assets';
const charImg   = (id, tier) => `${CDN}/npc/m/${id}${tier===81?'_81':tier>=4?'_04':tier>=3?'_03':'_01'}.jpg`;
const weaponImg = id => `${CDN}/weapon/m/${id}.jpg`;
const summonImg = id => `${CDN}/summon/m/${id}.jpg`;

// ── DB caching ─────────────────────────────────────────────────────────────
// Each DB is stored in chrome.storage.local as:
//   db_cache_characters: { data: {...}, synced_at: <timestamp> }
// On boot we load from cache if available. User can force re-fetch per table.

const DB_CACHE_KEYS = {
  characters: 'db_cache_characters',
  weapons:    'db_cache_weapons',
  summons:    'db_cache_summons',
};

// Wiki values can contain HTML entities or tags. A DOMParser document is inert,
// so this reads the plain text without loading or running anything.
function plainText(value) {
  if (Array.isArray(value)) return value.map(plainText);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plainText(v)]));
  }
  if (typeof value !== 'string' || !/[&<]/.test(value)) return value;
  return new DOMParser().parseFromString(value, 'text/html').body.textContent;
}

function ingestDBData(key, raw) {
  const data = plainText(raw);
  db[key] = {};
  if (Array.isArray(data)) {
    data.forEach(row => { if (row.id) db[key][String(Number(row.id))] = row; });
  } else {
    Object.entries(data).forEach(([id, val]) => {
      db[key][String(Number(id))] = typeof val === 'string' ? { name: val } : val;
    });
  }
  // Arcarum summons use a different ID in-game vs the wiki DB.
  // Observed offset: game_id = wiki_id + 77000, consistent across all known SSR entries.
  // Index each Arcarum row at its game ID too so all lookups (element, name, series) resolve.
  if (key === 'summons') {
    Object.values(db.summons).forEach(row => {
      if (row.series === 'arcarum') {
        const gameId = String(Number(row.id) + 77000);
        if (!db.summons[gameId]) db.summons[gameId] = row;
      }
    });
  }
}

// Enrich stored roster items that lack element using the freshly loaded DB.
// Updates both the in-memory roster and chrome.storage.local.
async function enrichRosterFromDB(key) {
  let changed = false;
  roster[key].forEach(item => {
    if (!item.element) {
      const el = (db[key][String(Number(item.master_id))]?.element || '').toLowerCase().trim();
      if (el) { item.element = el; changed = true; }
    }
  });
  if (changed) await chrome.storage.local.set({ [key]: roster[key] });
}

// Load all DBs — from cache first, network only if cache is empty
async function loadDB() {
  const cacheKeys = Object.values(DB_CACHE_KEYS);
  const cached    = await chrome.storage.local.get(cacheKeys);

  await Promise.all(Object.entries(DB_URLS).map(async ([key, url]) => {
    const cacheKey   = DB_CACHE_KEYS[key];
    const cacheEntry = cached[cacheKey];

    if (cacheEntry?.data && Object.keys(cacheEntry.data).length > 0) {
      // Cache hit — load from storage
      ingestDBData(key, cacheEntry.data);
      await enrichRosterFromDB(key);
      console.log(`[DB] ${key}: loaded ${Object.keys(db[key]).length} entries from cache (synced ${formatAge(cacheEntry.synced_at)} ago)`);
    } else {
      // Cache miss — fetch from network
      await syncDB(key, url, { silent: true });
    }
  }));

  updateSyncPanel();
}

// Fetch a single DB via background service worker (bypasses CORS) and cache it
async function syncDB(key, url, { silent = false } = {}) {
  const btn = document.getElementById(`sync-btn-${key}`);
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing…'; }

  try {
    // Ask background.js to do the fetch — it has no CORS restrictions
    const result = await chrome.runtime.sendMessage({ type: 'FETCH_DB', url });
    if (!result.ok) throw new Error(result.error);

    const data = result.data;
    ingestDBData(key, data);
    await enrichRosterFromDB(key);

    await chrome.storage.local.set({
      [DB_CACHE_KEYS[key]]: { data, synced_at: Date.now() },
    });

    console.log(`[DB] ${key}: synced ${Object.keys(db[key]).length} entries`);
    if (!silent) {
      showStatus(`✅ ${capitalize(key)} DB synced — ${Object.keys(db[key]).length} entries`, 'success');
      updateSyncPanel();
      rebuildDynamicFilters();
      render();
    }
  } catch (e) {
    console.warn(`[DB] Failed to sync ${key}:`, e.message);
    if (!silent) showStatus(`❌ Failed to sync ${key} DB: ${e.message}`, 'error');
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

// ── DOM helper ─────────────────────────────────────────────────────────────
// Captured, imported and wiki values go in as text, never as HTML.
function makeEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ── DB lookup helpers ──────────────────────────────────────────────────────
function dbGet(type, master_id)   { return db[type][String(Number(master_id))] || db[type][String(master_id)] || null; }
function getName(type, id)         { return dbGet(type, id)?.name    || null; }
function getSeries(type, id)       { return dbGet(type, id)?.series  || null; }
function getCharType(id)           { return dbGet('characters', id)?.type   || null; }
function getCharRace(id)           { return dbGet('characters', id)?.race   || []; }
function getCharWeapon(id)         { return dbGet('characters', id)?.weapon || []; }
function getWeaponType(id)         { return dbGet('weapons', id)?.type      || null; }
const RARITY_NUM_TO_LABEL = { '4': 'SSR', '3': 'SR', '2': 'R', '1': 'N' };
function getRarity(type, id, item)  {
  return RARITY_NUM_TO_LABEL[item?.rarity] || dbGet(type, id)?.rarity || null;
}
function getElement(type, item)    { return item.element || dbGet(type, item.master_id)?.element?.toLowerCase() || ''; }

// ── Load roster from chrome.storage.local ─────────────────────────────────
let lastFullSyncs = { characters: 0, weapons: 0, summons: 0 };

async function loadFromStorage() {
  const res = await chrome.storage.local.get([
    'characters', 'weapons', 'summons',
    'pagination_characters', 'pagination_weapons', 'pagination_summons',
    'last_full_sync_characters', 'last_full_sync_weapons', 'last_full_sync_summons',
    'session_added',
  ]);
  lastFullSyncs = {
    characters: res.last_full_sync_characters || 0,
    weapons:    res.last_full_sync_weapons    || 0,
    summons:    res.last_full_sync_summons    || 0,
  };
  roster = {
    characters: res.characters || [],
    weapons:    res.weapons    || [],
    summons:    res.summons    || [],
  };
  paginations = {
    characters: res.pagination_characters || {},
    weapons:    res.pagination_weapons    || {},
    summons:    res.pagination_summons    || {},
  };
  updateStats(res.session_added || 0);
  const hasData = roster.characters.length || roster.weapons.length || roster.summons.length;
  document.getElementById('empty-state').style.display = hasData ? 'none' : '';
  document.getElementById('content').style.display     = hasData ? ''     : 'none';
  rebuildDynamicFilters();
  render();
}

// ── Sync toggle ───────────────────────────────────────────────────────────
function applySyncToggleUI(enabled) {
  const btn   = document.getElementById('sync-toggle-btn');
  const label = document.getElementById('sync-toggle-label');
  document.getElementById('sync-icon-on').style.display  = enabled ? '' : 'none';
  document.getElementById('sync-icon-off').style.display = enabled ? 'none' : '';
  label.textContent = enabled ? 'Syncing' : 'Paused';
  btn.classList.toggle('paused', !enabled);
}

document.getElementById('sync-toggle-btn').addEventListener('click', async () => {
  const res = await chrome.storage.local.get('sync_enabled');
  const current = res.sync_enabled !== false;
  await chrome.storage.local.set({ sync_enabled: !current });
  applySyncToggleUI(!current);
  showStatus(!current ? '▶ Sync resumed — capturing game traffic' : '⏸ Sync paused — game traffic ignored', 'success');
});

// ── Live updates — listen to storage changes from content script ───────────
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;

  if ('sync_enabled' in changes) {
    applySyncToggleUI(changes.sync_enabled.newValue !== false);
  }

  const rosterKeys = ['characters', 'weapons', 'summons'].filter(k => changes[k]);
  rosterKeys.forEach(k => { roster[k] = changes[k].newValue || []; });

  // Enrich any newly-arrived items that have no element yet
  if (rosterKeys.length) {
    await Promise.all(rosterKeys.map(k => enrichRosterFromDB(k)));
  }

  const hasData = roster.characters.length || roster.weapons.length || roster.summons.length;
  document.getElementById('empty-state').style.display = hasData ? 'none' : '';
  document.getElementById('content').style.display     = hasData ? ''     : 'none';

  // Flash live badge
  const badge = document.getElementById('live-badge');
  badge.classList.add('active');
  clearTimeout(liveTimeout);
  liveTimeout = setTimeout(() => badge.classList.remove('active'), 3000);

  // Update per-category paginations
  ['pagination_characters', 'pagination_weapons', 'pagination_summons'].forEach(k => {
    if (changes[k]) paginations[k.replace('pagination_', '')] = changes[k].newValue || {};
  });

  // Update last full sync timestamps
  ['last_full_sync_characters', 'last_full_sync_weapons', 'last_full_sync_summons'].forEach(k => {
    if (changes[k]) lastFullSyncs[k.replace('last_full_sync_', '')] = changes[k].newValue || 0;
  });

  // Update session counter
  const sessionAdded = changes.session_added?.newValue || 0;
  updateStats(sessionAdded);

  rebuildDynamicFilters();
  render();
});

function updatePageInfo() {
  const el  = document.getElementById('page-info');
  const lfs = document.getElementById('last-full-sync');

  // Update last full sync label for the active tab
  const lfsTs = lastFullSyncs[activeTab];
  if (lfsTs) {
    lfs.textContent = `Last full sync: ${formatLastSeen(lfsTs)}`;
    lfs.style.display = '';
  } else {
    lfs.textContent = '';
    lfs.style.display = 'none';
  }

  // Page progress is only meaningful when viewing the full unfiltered list.
  // When an element filter is active the pagination data doesn't correspond
  // to what the user is looking at, so hide it to avoid confusion.
  if (activeEl !== 'all') {
    el.textContent = '';
    el.className = 'page-info';
    return;
  }
  const p = paginations[activeTab];
  if (p?.last > 0) {
    if (p.filtered) {
      // Last captured page came from a filtered in-game browse — full-scan status unknown.
      el.textContent = '⚠ Last scan was filtered — browse all items for full status';
      el.className = 'page-info incomplete';
    } else {
      const done = p.current >= p.last;
      if (done) {
        el.textContent = '✓ All captured — scroll again for new items';
        el.className = 'page-info complete';
      } else {
        el.textContent = `⚠ Page ${p.current} / ${p.last} — scroll to load remaining`;
        el.className = 'page-info incomplete';
      }
    }
  } else {
    el.textContent = '';
    el.className = 'page-info';
  }
}

function updateStats(sessionAdded) {
  document.getElementById('stat-chars').textContent   = roster.characters.length;
  document.getElementById('stat-weapons').textContent = roster.weapons.length;
  document.getElementById('stat-summons').textContent = roster.summons.length;

  const sessionEl = document.getElementById('session-stat');
  if (sessionAdded > 0) {
    sessionEl.style.display = '';
    document.getElementById('stat-session').textContent = `+${sessionAdded}`;
  }

  updatePageInfo();
}

// ── Tabs ────────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeTab = btn.dataset.tab;
    activeEl = activeEvo = activeSeries = activeType = activeRace = activeWeapon = activeRarity = 'all';
    activeSort = 'stars';
    activeExtra.clear();
    document.querySelectorAll('[data-el]').forEach(p  => p.classList.toggle('active', p.dataset.el  === 'all'));
    document.querySelectorAll('[data-extra]').forEach(p => p.classList.remove('active'));
    document.getElementById('evo-select').value = 'all';
    document.getElementById('ring-filter').style.display = activeTab === 'characters' ? '' : 'none';
    document.getElementById('sort-select').value = 'stars';
    document.getElementById('controls').classList.toggle('team-active', activeTab === 'team');
    document.getElementById('team-options').style.display = activeTab === 'team' ? '' : 'none';
    rebuildDynamicFilters();
    render();
    updatePageInfo();
  });
});

// ── Element pills ──────────────────────────────────────────────────────────
document.getElementById('element-filters').addEventListener('click', e => {
  const pill = e.target.closest('[data-el]');
  if (!pill) return;
  activeEl = pill.dataset.el;
  document.querySelectorAll('[data-el]').forEach(p => p.classList.toggle('active', p.dataset.el === activeEl));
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
  if (activeExtra.has(key)) { activeExtra.delete(key); pill.classList.remove('active'); }
  else { activeExtra.add(key); pill.classList.add('active'); }
  render();
});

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
document.getElementById('size-full').addEventListener('click', () => {
  activeSize = 'full';
  document.getElementById('size-full').classList.add('active');
  document.getElementById('size-compact').classList.remove('active');
  render();
});
document.getElementById('size-compact').addEventListener('click', () => {
  activeSize = 'compact';
  document.getElementById('size-compact').classList.add('active');
  document.getElementById('size-full').classList.remove('active');
  render();
});

// ── Search ─────────────────────────────────────────────────────────────────
document.getElementById('search').addEventListener('input', e => {
  searchQuery = e.target.value.trim().toLowerCase();
  render();
});

// ── Dynamic filter dropdowns ───────────────────────────────────────────────
function buildSelect(id, opts, activeVal, placeholder) {
  const sel = document.getElementById(id);
  sel.replaceChildren(new Option(placeholder, 'all'),
    ...opts.map(o => new Option(o, o, activeVal === o, activeVal === o)));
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

  if (isChar) {
    buildSelect('char-type-select',   collectUnique(items, i => getCharType(i.master_id)),   activeType,   'All Types');
    buildSelect('char-race-select',   collectUnique(items, i => getCharRace(i.master_id)),   activeRace,   'All Races');
    buildSelect('char-weapon-select', collectUnique(items, i => getCharWeapon(i.master_id)), activeWeapon, 'All Weapons');
  }

  const typeWrap = document.getElementById('type-filter-wrap');
  typeWrap.style.display = isWeapon ? '' : 'none';
  if (isWeapon) {
    const opts = collectUnique(items, i => getWeaponType(i.image_id || i.master_id));
    if (opts.length) buildSelect('type-select', opts, activeType, 'All Types');
    else typeWrap.style.display = 'none';
  }

  const seriesOpts = collectUnique(items, i => getSeries(activeTab, i.master_id));
  const seriesWrap = document.getElementById('series-filter-wrap');
  if (seriesOpts.length && !isChar) {
    seriesWrap.style.display = '';
    buildSelect('series-select', seriesOpts, activeSeries, 'All Series');
  } else {
    seriesWrap.style.display = 'none';
    activeSeries = 'all';
  }

  // Rarity — all tabs; read from DB label with fallback to item's own numeric rarity field
  const rarityOrder = ['SSR', 'SR', 'R'];
  const rarityOpts  = rarityOrder.filter(r =>
    items.some(i => getRarity(activeTab, i.master_id, i) === r)
  );
  buildSelect('rarity-select', rarityOpts, activeRarity, 'All Rarities');
}

// ── Render ─────────────────────────────────────────────────────────────────
function render() {
  const isTeam = activeTab === 'team';
  document.getElementById('grid').style.display      = isTeam ? 'none' : '';
  document.getElementById('team-view').style.display = isTeam ? '' : 'none';
  if (isTeam) { renderTeam(); return; }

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
          || i.master_id?.toLowerCase().includes(searchQuery)
          || i.instance_id?.toLowerCase().includes(searchQuery);
    });
  }

  if (activeRarity !== 'all') {
    items = items.filter(i => getRarity(activeTab, i.master_id, i) === activeRarity);
  }

  // Sort
  items = [...items].sort((a, b) => {
    switch (activeSort) {
      case 'name': {
        const na = getName(activeTab, a.master_id) || a.master_id;
        const nb = getName(activeTab, b.master_id) || b.master_id;
        return na.localeCompare(nb);
      }
      case 'id':
        return a.master_id.localeCompare(b.master_id);
      case 'level':
        return b.level - a.level || b.evolution - a.evolution;
      case 'stars':
      default:
        return (b.evolution - a.evolution) || (b.level - a.level);
    }
  });
  countLabel.textContent = `${items.length} shown`;

  updatePageInfo();

  if (!items.length) {
    grid.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-dim);font-size:13px">No items match the current filters.</div>';
    return;
  }

  grid.innerHTML = '';
  items.forEach(item => grid.appendChild(makeCard(item, activeTab)));
}

// ── Card ───────────────────────────────────────────────────────────────────
function makeCard(item, type) {
  const card = document.createElement('div');
  const el = getElement(type, item);
  card.className = `card ${el}`;

  let imgSrc;
  if (type === 'characters') imgSrc = charImg(item.master_id, item.art_tier);
  else if (type === 'weapons') imgSrc = weaponImg(item.image_id || item.master_id);
  else imgSrc = summonImg(item.master_id);

  const img = document.createElement('img');
  img.className = 'card-img';
  img.src = imgSrc;
  img.alt = getName(type, item.master_id) || item.master_id;
  img.onerror = function () {
    this.style.display = 'none';
    const fb = document.createElement('div');
    fb.className = 'card-img-fallback';
    fb.textContent = getName(type, item.master_id) || item.master_id;
    card.insertBefore(fb, card.firstChild);
  };
  card.appendChild(img);

  if (item.is_used) {
    const dot = document.createElement('div');
    dot.className = 'in-use-dot';
    card.appendChild(dot);
  }

  const info    = document.createElement('div');
  info.className = 'card-info';
  const evoNum  = item.evolution || 0;
  const evoClass = evoNum >= 6 ? 'evo6' : evoNum >= 5 ? 'evo5' : 'evo4';
  const evoStars = '★'.repeat(evoNum) + (evoNum < 6 ? '☆'.repeat(6 - evoNum) : '');
  const name    = getName(type, item.master_id);
  const charType = type === 'characters' ? getCharType(item.master_id) : null;
  const series  = getSeries(type, item.master_id);

  if (name) info.appendChild(makeEl('div', 'card-name', name));
  if (charType || series) info.appendChild(makeEl('div', 'card-series', charType || series));
  info.appendChild(makeEl('div', `card-evo ${evoClass}`, evoStars));
  info.appendChild(makeEl('div', 'card-level', `Lv ${item.level}${item.phase ? ' · P' + item.phase : ''}`));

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
  info.appendChild(badges);
  card.appendChild(info);
  card.addEventListener('click', () => showDetail(item, type, imgSrc));
  return card;
}

// ── Team tab ───────────────────────────────────────────────────────────────
// The rules live in suggester.js and the tags in data/fire-tags.json.
// Both match on master_id, so every version of a character is its own entry.
let fireTags        = null;
let fireTagsLoading = false;

async function loadFireTags() {
  if (fireTags || fireTagsLoading) return;
  fireTagsLoading = true;
  try {
    const res = await fetch(chrome.runtime.getURL('data/fire-tags.json'));
    fireTags = await res.json();
  } catch (e) {
    console.warn('[Team] Failed to load Fire tags:', e.message);
    showStatus('❌ Could not load the Fire tags file', 'error');
  } finally {
    fireTagsLoading = false;
  }
  if (activeTab === 'team' && fireTags) render();
}

['team-mode', 'team-main', 'team-strategy', 'team-hp'].forEach(id =>
  document.getElementById(id).addEventListener('change', () => { if (activeTab === 'team') render(); }));

function teamSection(title, subtitle) {
  const sec = makeEl('section', 'team-section');
  sec.appendChild(makeEl('h2', 'team-title', title));
  if (subtitle) sec.appendChild(makeEl('p', 'team-sub', subtitle));
  return sec;
}

function teamChips(list) {
  const wrap = makeEl('div', 'team-chips');
  list.forEach(({ text, off }) =>
    wrap.appendChild(makeEl('span', `team-chip${off ? ' locked' : ''}`, off ? `${text} (${off})` : text)));
  return wrap;
}

function teamCard(item, type, tag, { label, meta, chips, note }) {
  const row = makeEl('div', 'team-card');
  const card = makeCard(item, type);
  row.appendChild(card);
  const body = makeEl('div', 'team-card-body');
  if (label) body.appendChild(makeEl('div', 'team-label', label));
  body.appendChild(makeEl('div', 'team-name', tag.name));
  if (meta) body.appendChild(makeEl('div', 'team-meta', meta));
  body.appendChild(teamChips(chips));
  if (note) body.appendChild(makeEl('div', 'team-note', note));
  row.appendChild(body);
  return row;
}

// The search runs in a worker because it can take seconds. Its result is reused
// until something that affects the answer changes, so live updates stay cheap.
let teamWorker = null;
let teamJob    = null;   // { key, optionsKey } being worked on
let teamResult = null;   // { key, optionsKey, grid, team } or { key, optionsKey, error }

// Only the fields suggester.js reads. A new one there has to be added here too.
function teamKey(optionsKey) {
  const pick = (list, fields) => list.map(i => fields.map(f => i[f]));
  return JSON.stringify([
    optionsKey,
    pick(roster.weapons,    ['instance_id', 'master_id', 'level', 'evolution', 'skill_level']),
    pick(roster.summons,    ['master_id', 'level', 'evolution']),
    pick(roster.characters, ['instance_id', 'master_id', 'level', 'evolution', 'has_npcaugment', 'arousal_level']),
  ]);
}

function stopTeamWorker() {
  teamWorker?.terminate();
  teamWorker = null;
  teamJob = null;
}

function startTeamSearch(key, optionsKey, options) {
  if (teamJob) {
    // New options make the running search useless. A roster change alone lets it
    // finish, or steady live updates would keep restarting it and show nothing.
    if (teamJob.optionsKey === optionsKey) return;
    stopTeamWorker();
  }
  if (!teamWorker) {
    teamWorker = new Worker('suggester-worker.js');
    teamWorker.onmessage = e => finishTeamSearch(e.data);
    teamWorker.onerror = e => {
      console.warn('[Team] Suggester failed:', e.message);
      const job = teamJob;
      stopTeamWorker();
      teamJob = job;
      finishTeamSearch({ error: e.message || 'unknown error' });
    };
  }
  teamJob = { key, optionsKey };
  teamWorker.postMessage({ roster, tags: fireTags, options });
}

function finishTeamSearch(result) {
  teamResult = { ...teamJob, ...result };
  teamJob = null;
  if (activeTab === 'team') render();
}

function renderTeam() {
  const view = document.getElementById('team-view');
  document.getElementById('section-label').textContent = 'Fire team';
  document.getElementById('count-label').textContent = '';
  updatePageInfo();
  view.textContent = '';
  if (!fireTags) { view.appendChild(makeEl('p', 'team-sub', 'Loading Fire tags…')); loadFireTags(); return; }

  const val = id => document.getElementById(id).value;
  const options = { mode: val('team-mode'), mainType: val('team-main'), strategy: val('team-strategy'), hp: Number(val('team-hp')) };
  const optionsKey = JSON.stringify(options);
  const key = teamKey(optionsKey);
  if (teamResult?.key !== key) startTeamSearch(key, optionsKey, options);
  // While an update is computed, keep showing the last answer for the same options
  if (teamResult?.optionsKey !== optionsKey) {
    view.appendChild(makeEl('p', 'team-sub', 'Working out the best team…'));
    return;
  }
  if (teamResult.error) {
    view.appendChild(makeEl('p', 'team-warning', `The suggester failed: ${teamResult.error}`));
    return;
  }
  if (teamResult.key !== key) view.appendChild(makeEl('p', 'team-sub', 'Updating…'));
  const { grid: g, team: t } = teamResult;
  // The worker returns copies; show the current item where it still exists
  const live = Object.fromEntries(['weapons', 'characters'].map(type =>
    [type, new Map(roster[type].map(i => [i.instance_id, i]))]));
  const current = (item, type) => live[type].get(item.instance_id) || item;

  // Weapon grid
  const gridSec = teamSection('Weapon grid', g.weapons.length
    ? `Main summon: ${g.summon}, with a helper's ${g.summon}. The percentage is how much each weapon adds to the grid's score.`
    : '');
  const gridList = makeEl('div', 'team-list');
  g.weapons.forEach(w => gridList.appendChild(teamCard(current(w.item, 'weapons'), 'weapons', w.tag, {
    label: w === g.main ? 'Main hand' : '',
    meta:  `Skill Lv ${w.item.skill_level} · +${w.share.toFixed(1)}%`,
    chips: w.reasons,
  })));
  gridSec.appendChild(gridList);
  g.warnings.forEach(msg => gridSec.appendChild(makeEl('p', 'team-warning', msg)));
  view.appendChild(gridSec);

  // Characters
  const label = GBFSuggester.TAG_LABEL;
  const charCard = (c, slot) => teamCard(current(c.item, 'characters'), 'characters', c.tag, {
    label: slot,
    meta:  `Full auto grade ${c.tag.grades.full_auto} · score ${c.score.toFixed(1)}`,
    chips: c.tag.tags.map(k => ({ text: label[k] || k })),
    note:  c.tag.note,
  });
  const teamSec = teamSection('Characters', t.front.length
    ? 'Picked beside your main character. Two versions of the same character are never put in one team.'
    : 'No tagged Fire characters in your roster yet.');
  const charList = makeEl('div', 'team-list');
  t.front.forEach(c => charList.appendChild(charCard(c, 'Front row')));
  t.back.forEach(c => charList.appendChild(charCard(c, 'Back row')));
  teamSec.appendChild(charList);
  view.appendChild(teamSec);

  if (t.others.length) {
    const sec = teamSection('Next best');
    const list = makeEl('div', 'team-list');
    t.others.forEach(c => list.appendChild(charCard(c, '')));
    sec.appendChild(list);
    view.appendChild(sec);
  }

  // What the suggester could not judge, so nothing is hidden
  const idKey   = i => String(Number(i.master_id));
  const unknown = type => roster[type].filter(i =>
    !fireTags[type][idKey(i)] && getElement(type, i) === 'fire' && getRarity(type, i.master_id, i) === 'SSR');
  const names = [...new Set([
    ...t.untagged.map(c => c.tag.name),
    ...g.unscored.map(w => fireTags.weapons[idKey(w)].name),
    ...['characters', 'weapons'].flatMap(type => unknown(type).map(i => getName(type, i.master_id) || i.master_id)),
  ])];
  if (names.length) view.appendChild(teamSection('Not scored yet', `You own these Fire SSRs, but they have no tags: ${names.join(', ')}.`));
}

// ── Detail panel ───────────────────────────────────────────────────────────
function showDetail(item, type, imgSrc) {
  document.getElementById('detail-img').src = imgSrc;
  document.getElementById('detail-panel').classList.add('open');
  document.getElementById('detail-overlay').classList.add('open');

  const name    = getName(type, item.master_id);
  const series  = getSeries(type, item.master_id);
  const wtype   = type === 'weapons'    ? getWeaponType(item.image_id || item.master_id) : null;
  const ctype   = type === 'characters' ? getCharType(item.master_id)   : null;
  const crace   = type === 'characters' ? getCharRace(item.master_id)   : [];
  const cweapon = type === 'characters' ? getCharWeapon(item.master_id) : [];

  let rows = [];
  if (type === 'characters') {
    rows = [
      ['Master ID',   item.master_id],
      ['Element',     item.element],
      ['Uncap',       `${item.evolution}★`],
      ['Level',       item.level],
      ['Type',        ctype || '—'],
      ['Race',        crace.length  ? crace.join(', ')  : '—'],
      ['Weapon',      cweapon.length ? cweapon.join(', ') : '—'],
      ['Arousal',     item.arousal_level > 0 ? `Level ${item.arousal_level}` : '—'],
      ['Ring',        item.has_npcaugment ? '✓' : '—'],
      ['In Use',      item.is_used ? '✓' : '—'],
      ['Instance ID', item.instance_id],
    ];
  } else if (type === 'weapons') {
    rows = [
      ['Master ID',   item.master_id],
      ['Element',     item.element],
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
      ['Element',     item.element],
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

  rows.push(['Last Synced', formatLastSeen(item.last_seen)]);

  const wikiSlug = type === 'summons'
    ? (dbGet('summons', item.master_id)?.link || null)
    : (dbGet(type, item.master_id)?._pageName || (name ? name.replace(/ /g, '_') : null));
  const wikiUrl  = wikiSlug ? `https://gbf.wiki/${encodeURIComponent(wikiSlug)}` : null;

  const body = document.getElementById('detail-body');
  body.replaceChildren(makeEl('div', 'detail-id', type.slice(0, -1).toUpperCase()));
  if (name) body.appendChild(makeEl('div', 'detail-name', name));
  body.appendChild(makeEl('div', `detail-element ${item.element}`, item.element || '—'));

  const addRow = (label, value) => {
    const row = makeEl('div', 'detail-row');
    const val = makeEl('span', 'value', value);
    row.append(makeEl('span', 'label', label), val);
    body.appendChild(row);
    return val;
  };
  if (wikiUrl) {
    const link = makeEl('a', 'wiki-link', 'Wiki Page ↗');
    link.href = wikiUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    addRow('Wiki').appendChild(link);
  }
  rows.forEach(([label, value]) => addRow(label, value));
  if (type === 'weapons' && item.skill1) {
    [item.skill1, item.skill2, item.skill3].forEach((skill, i) => {
      if (skill) addRow(`Skill ${i + 1}`, skill).style.fontSize = '10px';
    });
  }
  if (type === 'weapons' && item.augment?.length) {
    const list = makeEl('div', 'augment-list');
    item.augment.forEach(a => list.appendChild(makeEl('div', '', `Skill ${a.skill_id} ${a.show_value}`)));
    body.appendChild(list);
  }
}

document.getElementById('detail-close').addEventListener('click', closeDetail);
document.getElementById('detail-overlay').addEventListener('click', closeDetail);
function closeDetail() {
  document.getElementById('detail-panel').classList.remove('open');
  document.getElementById('detail-overlay').classList.remove('open');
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

  try {
    const data = JSON.parse(await file.text());

    if (data.type === 'gbf_database') {
      await importDatabase(data);
    } else {
      await importRoster(data);
    }
  } catch (err) {
    showStatus('❌ Invalid JSON file', 'error');
  }
});

async function importRoster(data) {
  const existing = await chrome.storage.local.get(['characters', 'weapons', 'summons']);
  const merged   = {
    characters: existing.characters || [],
    weapons:    existing.weapons    || [],
    summons:    existing.summons    || [],
  };
  let added = 0;
  ['characters', 'weapons', 'summons'].forEach(key => {
    if (!Array.isArray(data[key])) return;
    data[key].forEach(item => {
      if (!merged[key].find(x => x.instance_id === item.instance_id)) {
        merged[key].push(item);
        added++;
      }
    });
  });
  await chrome.storage.local.set({ ...merged, last_updated: Date.now() });
  showStatus(`✅ Roster imported — ${added} new items added`, 'success');
}

async function importDatabase(data) {
  const keys   = ['characters', 'weapons', 'summons'];
  const update = {};
  let total    = 0;

  keys.forEach(key => {
    if (!data[key] || typeof data[key] !== 'object') return;
    update[DB_CACHE_KEYS[key]] = { data: data[key], synced_at: data.exported_at ? new Date(data.exported_at).getTime() : Date.now() };
    ingestDBData(key, data[key]);
    total += Object.keys(db[key]).length;
  });

  await Promise.all(keys.filter(k => data[k]).map(k => enrichRosterFromDB(k)));

  await chrome.storage.local.set(update);
  updateSyncPanel();
  rebuildDynamicFilters();
  render();
  showStatus(`✅ Database imported — ${total} total entries loaded`, 'success');
}

// Export roster
document.getElementById('export-btn').addEventListener('click', async () => {
  const res = await chrome.storage.local.get(['characters', 'weapons', 'summons']);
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

  const hasAny = Object.values(DB_CACHE_KEYS).some(k => cached[k]?.data);
  if (!hasAny) {
    showStatus('❌ No database loaded — sync at least one DB first', 'error');
    return;
  }

  const payload = {
    type:        'gbf_database',
    exported_at: new Date().toISOString(),
  };
  Object.entries(DB_CACHE_KEYS).forEach(([key, cacheKey]) => {
    payload[key] = cached[cacheKey]?.data || {};
  });

  downloadJSON(payload, `gbf_database_${new Date().toISOString().slice(0,10)}.json`);
  showStatus('✅ Database exported', 'success');
});

// Clear roster only
document.getElementById('clear-btn').addEventListener('click', async () => {
  if (!confirm('Clear all captured roster data? This cannot be undone.')) return;
  await chrome.runtime.sendMessage({ type: 'GBF_CLEAR' });
  showStatus('🗑 Roster cleared', 'success');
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
  return map[String(g)] || (g ? `Group ${g}` : '—');
}

// ── Boot ───────────────────────────────────────────────────────────────────
(async () => {
  await loadDB();
  await loadFromStorage();
  const syncRes = await chrome.storage.local.get('sync_enabled');
  applySyncToggleUI(syncRes.sync_enabled !== false);
})();