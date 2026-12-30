// ── GBF Roster — Content Script ─────────────────────────────────────────────
// Runs inside game.granbluefantasy.jp
// Intercepts XHR + fetch, parses inventory responses, sends to background.js

(function () {
  'use strict';

  // ── Sync toggle ──────────────────────────────────────────────────────────────
  // Default ON; bridge.js will post the real persisted value shortly after load.
  let syncEnabled = true;
  window.addEventListener('message', event => {
    if (event.source !== window || !event.data?.__gbfRosterSync) return;
    syncEnabled = event.data.syncEnabled !== false;
  });

  // ── Element maps ────────────────────────────────────────────────────────────
  const ELEMENT_FROM_FILTER = {
    '100000': 'fire',  '010000': 'water', '001000': 'earth',
    '000100': 'wind',  '000010': 'light', '000001': 'dark',
    '10000':  'fire',  '01000':  'water', '00100':  'earth',
    '00010':  'wind',  '00001':  'dark',
  };
  const ELEMENT_FROM_DIGIT = {
    '1': 'fire', '2': 'water', '3': 'earth',
    '4': 'wind', '5': 'light', '6': 'dark',
  };

  // ── Lists the game serves ───────────────────────────────────────────────────
  const CATEGORY = { npc: 'characters', npcs: 'characters', weapon: 'weapons', summon: 'summons' };

  // Which capture a request path is, or null to ignore it. `place` is where the
  // listed items are kept; null means the page shows owned items without saying
  // where, so it can only add and update. Anything not listed here (support
  // summons, party candidates, unknown paths) may show items the player does not
  // own.
  function routeFor(url) {
    const { origin, pathname: path } = new URL(url, window.location.href);
    if (origin !== window.location.origin) return null;   // not the game
    let m;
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
  function captureRoute(url) {
    return syncEnabled ? routeFor(url) : null;
  }

  // ── XHR Intercept ───────────────────────────────────────────────────────────
  const OrigXHR = window.XMLHttpRequest;
  function PatchedXHR() {
    const xhr = new OrigXHR();
    let url = '';
    let listening = false;
    const origOpen = xhr.open.bind(xhr);
    const origSend = xhr.send.bind(xhr);
    xhr.open = (m, u, ...a) => { url = u; return origOpen(m, u, ...a); };
    function onStateChange() {
      if (xhr.readyState !== 4 || xhr.status !== 200) return;
      try {
        const route = captureRoute(url);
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
      const route = captureRoute(input?.url || String(input));
      if (route) res.clone().text().then(t => handleResponse(route, t)).catch(() => {});
    } catch (_) {}
    return res;
  };

  // ── Router ──────────────────────────────────────────────────────────────────
  function handleResponse(route, text) {
    if (!text || text[0] !== '{') return;
    const data = JSON.parse(text);
    if (!Array.isArray(data.list)) return;

    const { category, place } = route;
    const items = PARSERS[category](data.list, elementFromOptions(data.options));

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
    if (!syncEnabled) return;  // paused by user
    // Post to window so the isolated-world bridge.js can relay to background.js.
    // chrome.runtime.sendMessage is not reliably available in MAIN world content scripts.
    window.postMessage({ __gbfRoster: true, type: 'GBF_ITEMS', ...capture }, '*');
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

  // filter["6"] is the 6-element bitmask; filter["5"] is the rarity bitmask.
  function elementFromOptions(options) {
    if (!options?.filter) return '';
    return ELEMENT_FROM_FILTER[options.filter['6']] || '';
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
  function parseCharacters(list, el) {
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
  function parseWeapons(list, el) {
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
  function parseSummons(list, el) {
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
