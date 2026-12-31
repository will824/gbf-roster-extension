// ── GBF Roster — Content Script ─────────────────────────────────────────────
// Runs inside game.granbluefantasy.jp
// Intercepts XHR + fetch, parses owned items, sends to background.js

(function () {
  'use strict';

  // ── Sync toggle ──────────────────────────────────────────────────────────────
  // Default ON; bridge.js will post the real persisted value shortly after load.
  let syncEnabled = true;
  window.addEventListener('message', event => {
    if (event.source !== window || !event.data?.__gbfRosterSync) return;
    syncEnabled = event.data.syncEnabled !== false;
  });

  // ── Lists the game serves ───────────────────────────────────────────────────
  const CATEGORY = { npc: 'characters', npcs: 'characters', weapon: 'weapons', summon: 'summons' };
  const CRATE_CATEGORY = { 1: 'weapons', 2: 'summons' };
  const CRATE_PAGE_SIZE = 10;
  const MAX_PICKUP_IDS = 1000;

  // Which capture a request path is, or null to ignore it. `place` is where the
  // listed items are kept; null means the page shows owned items without saying
  // where, so it can only add and update. Anything not listed here (support
  // summons, party candidates, unknown paths) may show items the player does not
  // own.
  function routeFor(url, method) {
    const { origin, pathname: path } = new URL(url, window.location.href);
    if (origin !== window.location.origin) return null;   // not the game
    let m;
    if (method === 'POST' && path === '/present/receive') return { cratePickup: true };
    if (method === 'GET') {
      m = path.match(/^\/present\/(list)\/([012])\/(\d+(?:_\d+)*)\/([1-9]\d*)(?:\/0)?$/)
        || path.match(/^\/present\/(term)\/([012])\/(\d+(?:_\d+)*)\/([1-9]\d*)\/0\/0$/);
      const page = m ? Number(m[4]) : null;
      if (Number.isSafeInteger(page)) {
        return { crate: true, place: `crate:${m[1]}`, category: CRATE_CATEGORY[m[2]], page, filtered: m[3] !== '0' };
      }
    }
    // The game asks for its lists with either method; no other one reads a list
    if (method !== 'GET' && method !== 'POST') return null;
    if ((m = path.match(/^\/(npc|weapon|summon)\/list\/(\d+)\/?$/))) {
      return { category: CATEGORY[m[1]], place: 'inventory', page: Number(m[2]) };
    }
    if ((m = path.match(/^\/(weapon|summon)\/container_list\/(\d+)\/([\w-]+)\/?$/))) {
      return { category: CATEGORY[m[1]], place: `stash:${m[3]}`, page: Number(m[2]) };
    }
    if ((m = path.match(/^\/party\/(npcs|weapon|summon)(\/|$)/))) {
      return { category: CATEGORY[m[1]], place: null };
    }
    if (/^\/weapon\/enhancement_materials(\/|$)/.test(path)) {
      return { category: 'weapons', place: null };
    }
    return null;
  }

  // The route of a request whose response is worth reading, else null. Decided
  // from the address, so that no other response is copied or parsed.
  function captureRoute(url, method) {
    return syncEnabled ? routeFor(url, method.toUpperCase()) : null;
  }

  // ── XHR Intercept ───────────────────────────────────────────────────────────
  const OrigXHR = window.XMLHttpRequest;
  function PatchedXHR() {
    const xhr = new OrigXHR();
    let url = '';
    let method = '';
    let listening = false;
    const origOpen = xhr.open.bind(xhr);
    const origSend = xhr.send.bind(xhr);
    xhr.open = (m, u, ...a) => { url = u; method = String(m); return origOpen(m, u, ...a); };
    function onStateChange() {
      if (xhr.readyState !== 4 || xhr.status < 200 || xhr.status > 299) return;
      try {
        const route = captureRoute(url, method);
        if (route) handleResponse(route, xhr.responseText);
      } catch (_) {}
    }
    xhr.send = (...a) => {
      // Once per object: a reused XHR would otherwise gather one per request
      if (!listening) {
        listening = true;
        xhr.addEventListener('readystatechange', onStateChange);
      }
      return origSend(...a);
    };
    return xhr;
  }
  Object.setPrototypeOf(PatchedXHR, OrigXHR);
  PatchedXHR.prototype = OrigXHR.prototype;
  window.XMLHttpRequest = PatchedXHR;

  // ── Fetch Intercept ─────────────────────────────────────────────────────────
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await origFetch(input, init);
    // The page gets its response whatever happens here
    try {
      const route = captureRoute(input?.url || String(input), String(init?.method ?? input?.method ?? 'GET'));
      if (route && res.ok) {
        res.clone().text().then(t => handleResponse(route, t)).catch(() => {});
      }
    } catch (_) {}
    return res;
  };

  // ── Router ──────────────────────────────────────────────────────────────────
  function handleResponse(route, text) {
    if (!/^[ \t\r\n]*\{/.test(text)) return;
    const data = JSON.parse(text);
    if (route.cratePickup) return handlePickup(data);
    if (route.crate) return handleCratePage(route, data);
    if (!Array.isArray(data.list)) return;

    const { category, place } = route;
    const items = PARSERS[category](data.list);

    if (place === null) {
      if (items.length) sendItems({ category, items, place });
      return;
    }

    const pagination = {
      current: toPage(data.current, route.page),
      last:    toCount(data.last),
      count:   toCount(data.count),
      sort:    JSON.stringify([data.options?.sort ?? null, data.options?.sort_type ?? null]),
    };
    const filtered = isFilterActive(data.options);

    // An empty list matters only when the game says the whole list is empty.
    const saysEmpty = data.list.length === 0 && !filtered && pagination.count === 0;
    if (!items.length && !saysEmpty) return;

    sendItems({ category, items, place, pagination, filtered });
  }

  function sendItems(capture) {
    sendCapture({ type: 'GBF_ITEMS', ...capture });
  }

  function sendCapture(message) {
    if (!syncEnabled) return;  // paused by user
    // Post to window so the isolated-world bridge.js can relay to background.js.
    // chrome.runtime.sendMessage is not reliably available in MAIN world content scripts.
    window.postMessage({ __gbfRoster: true, ...message }, '*');
  }

  // The gift box uses a separate ID series. Keep its identifiers as strings.
  function giftId(value) {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
    const id = String(value);
    return /^\d{1,20}$/.test(id) ? id : null;
  }

  function handleCratePage({ category, place, page, filtered }, { list, count, last }) {
    if (!Array.isArray(list) || list.length > CRATE_PAGE_SIZE) return;
    const groups = { weapons: [], summons: [] };
    for (const gift of list) {
      const kind = giftId(gift?.item_kind_id);
      const target = CRATE_CATEGORY[kind];
      if (!target || (category && target !== category) || toCount(gift.received_at) !== 0) continue;
      const id = giftId(gift.id);
      const master = giftId(gift.item_id);
      const image = giftId(gift.item_image_id);
      const rarity = giftId(gift.rarity);
      const number = toCount(gift.number);
      if (!id || !master || !image || !/^[1-4]$/.test(rarity) || !number) continue;
      groups[target].push({ instance_id: `crate:${id}`, master_id: master, image_id: image, rarity, number });
    }

    if (!category) {
      for (const [kind, items] of Object.entries(groups)) {
        if (items.length) sendItems({ category: kind, items, place });
      }
      return;
    }

    const items = groups[category];
    const completePage = items.length === list.length;
    // The crate has no current field. A partly understood page cannot prove
    // that the crate is empty or be counted toward a full scan.
    const pagination = {
      current: page,
      last: completePage ? toCount(last) : null,
      count: completePage ? toCount(count) : null,
      sort: 'crate',
    };
    sendItems({ category, items, place, pagination, filtered });
  }

  function handlePickup({ presents, already_received, expired_present }) {
    if (![already_received, expired_present].every(list => Array.isArray(list) && !list.length)) return;
    const gifts = Array.isArray(presents) ? presents : [presents];
    if (gifts.length > MAX_PICKUP_IDS) return;
    const ids = new Set();
    for (const gift of gifts) {
      const id = giftId(gift?.id);
      const kind = giftId(gift?.item_kind_id);
      if (!id || !kind) return;
      if (CRATE_CATEGORY[kind]) ids.add(`crate:${id}`);
    }
    if (ids.size) sendCapture({ type: 'GBF_CRATE_RECEIVED', ids: [...ids] });
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────
  // The game gives counts and page numbers as integers or strings of digits.
  // Anything else is null: Number() would read false, [] or ' ' as 0 and true
  // as 1, and those decide what gets deleted.
  function toCount(value) {
    const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }

  // The page a list response is for. The page asked for stands in only when the
  // response gives none (or 0), not when it gives something unreadable.
  function toPage(value, asked) {
    if (value === undefined || value === null || value === '') return asked;
    const n = toCount(value);
    return n === 0 ? asked : n;
  }

  // Returns true if a meaningful in-game filter is active.
  //
  // options.filter: object of bitmask strings keyed by index.
  //   All values are "000..." when no filter is active.
  //   Any non-zero digit in any key means a filter is set.
  // options.rarity: '1'=N, '2'=R, '3'=SR, '4'=SSR; '' / absent = no rarity filter.
  // Every inventory and stash page has a filter object with keys: without one
  // there is no telling whether the list is filtered, so it counts as filtered.
  function isFilterActive(options) {
    const f = options?.filter;
    if (!f || typeof f !== 'object' || Array.isArray(f) || !Object.keys(f).length) return true;
    // Rarity filter
    if (options.rarity && options.rarity !== '0' && options.rarity !== '') return true;
    // Any filter key with a non-zero digit
    return Object.values(f).some(v => /[^0]/.test(String(v)));
  }

  // ── Character Parser ─────────────────────────────────────────────────────────
  function parseCharacters(list) {
    const out = [];
    list.forEach(c => {
      const iid = String(c.param?.id || '');
      const mid = String(c.master?.id || '');
      if (!iid || !mid) return;

      const img2       = String(c.param?.image_id_2 || '');
      const imgParts   = img2.split('_');
      const artTier    = imgParts[1] ? Number(imgParts[1]) : 1;
      const extraSuffix = imgParts[2] || '';
      const hasCostume  = extraSuffix !== '' && /^[0-9]+$/.test(extraSuffix) && Number(extraSuffix) > 0;
      const styleVariant = extraSuffix.startsWith('st') ? Number(extraSuffix.replace('st', '')) : 0;

      out.push({
        instance_id:   iid,
        master_id:     mid,
        level:         Number(c.param?.level    || 0),
        evolution:     Number(c.param?.evolution || 0),
        rarity:        String(c.param?.rarity    || c.master?.rarity || ''),
        element:       '',  // assigned later by DB enrichment in viewer
        specialty:     c.master?.specialty || [],
        lb_class:      String(c.param?.lb_class  || ''),
        arousal_level: Number(c.param?.arousal_level || 1),
        art_tier:      artTier,
        has_costume:   hasCostume,
        style_variant: styleVariant,
        active_style:  Number(c.param?.style || 1),
        has_npcaugment: Boolean(c.param?.has_npcaugment_constant),
        is_used:       Boolean(c.is_used),
        is_mypage:     Boolean(c.is_mypage),
        image_id_2:    img2,
      });
    });
    return out;
  }

  // ── Weapon Parser ────────────────────────────────────────────────────────────
  function parseWeapons(list) {
    const out = [];
    list.forEach(w => {
      const iid = String(w.param?.id || '');
      const mid = String(w.master?.id || w.param?.image_id || '');
      if (!iid || !mid) return;

      const rawImg   = String(w.param?.image_id || mid);
      const imgId    = rawImg.split('_')[0];
      const bullet   = w.param?.bullet;
      const maxBullets = (bullet && typeof bullet === 'object' && !Array.isArray(bullet))
        ? Number(bullet.max_set_count || 0) : 0;

      out.push({
        instance_id:   iid,
        master_id:     mid,
        image_id:      imgId,
        level:         Number(w.param?.level     || 0),
        evolution:     Number(w.param?.evolution  || 0),
        phase:         Number(w.param?.phase      || 0),
        max_evo:       Number(w.master?.max_evolution_level || 0),
        release_max_evo: Number(w.master?.release_max_evolution_level || 0),
        skill_level:   String(w.param?.skill_level || '1'),
        element:       '',  // assigned later by DB enrichment in viewer
        skill1:        w.master?.skill1_image || '',
        skill2:        w.master?.skill2_image || '',
        skill3:        w.master?.skill3_image || '',
        rarity:        String(w.master?.rarity || ''),
        group:         String(w.master?.is_group || ''),
        sold_price:    String(w.master?.sold_price || '5000'),
        archaic:       String(w.master?.archaic || ''),
        no_item_uncap: w.master?.can_not_upgrade_at_item === '1' || w.master?.can_not_upgrade_at_item === 1,
        is_arousal:          Boolean(w.param?.arousal?.is_arousal_weapon),
        arousal_unlocked:    w.param?.arousal?.is_complete_condition === true,
        arousal_battles_needed: (w.param?.arousal?.is_arousal_weapon && w.param?.arousal?.release_conditions?.[0]?.condition_value)
          ? Number(w.param.arousal.release_conditions[0].condition_value) : 0,
        arousal_level:       w.param?.arousal?.level     ? Number(w.param.arousal.level)     : 0,
        arousal_max_level:   w.param?.arousal?.max_level ? Number(w.param.arousal.max_level) : 0,
        arousal_form:        w.param?.arousal?.form      ? Number(w.param.arousal.form)      : 0,
        arousal_form_name:   w.param?.arousal?.form_name || '',
        arousal_caution:     Boolean(w.param?.arousal?.is_caution),
        bonus_attack:        Number(w.param?.bonus_attack || 0),
        bonus_hp:            Number(w.param?.bonus_hp     || 0),
        is_odiant:     Boolean(w.param?.odiant?.is_odiant_weapon),
        max_bullets:   maxBullets,
        is_locked:     w.param?.is_locked === '1' || w.param?.is_locked === true,
        is_used:       Boolean(w.is_used),
        augment:       w.param?.augment_skill_info?.[0] || [],
      });
    });
    return out;
  }

  // ── Summon Parser ────────────────────────────────────────────────────────────
  function parseSummons(list) {
    const out = [];
    list.forEach(s => {
      const iid = String(s.param?.id || '');
      const mid = String(s.master?.id || '').replace(/^0+/, '');
      if (!iid || !mid) return;

      const rawImg   = String(s.param?.image_id || '');
      const cleanImg = rawImg.split('_')[0];

      out.push({
        instance_id:   iid,
        master_id:     mid || cleanImg,
        level:         Number(s.param?.level     || 0),
        evolution:     Number(s.param?.evolution  || 0),
        phase:         Number(s.param?.phase      || 0),
        quality:       Number(s.param?.quality    || 0),
        element:       '',  // assigned later by DB enrichment in viewer
        rarity:        String(s.master?.rarity    || ''),
        max_evo:       Number(s.master?.max_evolution_level         || 0),
        release_max_evo: Number(s.master?.release_max_evolution_level || 0),
        sold_price:    String(s.master?.sold_price ?? '5000'),
        no_item_uncap: s.master?.can_not_upgrade_at_item === '1' || s.master?.can_not_upgrade_at_item === true,
        is_temporary:  Boolean(s.master?.is_temporary),
        is_used:       Boolean(s.is_used),
        is_mypage:     Boolean(s.is_mypage),
        is_locked:     s.param?.is_locked === true || s.param?.is_locked === '1',
      });
    });
    return out;
  }

  const PARSERS = { characters: parseCharacters, weapons: parseWeapons, summons: parseSummons };

  console.log('[GBF Roster] Content script active ✅');
})();
