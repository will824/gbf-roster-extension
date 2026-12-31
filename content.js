// ── GBF Roster — Content Script ─────────────────────────────────────────────
// Runs inside game.granbluefantasy.jp
// Intercepts XHR + fetch, parses owned items, sends to background.js

(function () {
  'use strict';

  // ── Sync toggle ──────────────────────────────────────────────────────────────
  // bridge.js posts the stored state as soon as the page starts to load. Until then
  // nothing is captured: a request sent earlier may be from before a Resume.
  // Every pause and Resume has its own `session`. A request keeps the state it
  // was sent in, and its answer counts only while that is still the present one.
  let sync = { enabled: false, session: null };
  window.addEventListener('message', event => {
    if (event.source !== window || !event.data?.__gbfRosterSync) return;
    const enabled = event.data.syncEnabled !== false;
    const session = event.data.session ?? null;
    if (enabled !== sync.enabled || session !== sync.session) sync = { enabled, session };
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
    if (method === 'POST' && /^\/present\/(term_)?receive_all$/.test(path)) return { cratePickup: true, all: true };
    if (method === 'GET') {
      if (path === '/container/content/index') return { stashes: 'all' };
      if ((m = path.match(/^\/rest\/container\/popup_move_list\/(weapon|summon)$/))) return { stashes: m[1] };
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
  // from the address, so that no other response is copied or parsed. `sent` is
  // the sync state the request was sent in.
  function captureRoute(url, method, sent) {
    return isCurrent(sent) ? routeFor(url, method.toUpperCase()) : null;
  }

  function isCurrent(sent) {
    return sent === sync && sent.enabled;
  }

  // ── XHR Intercept ───────────────────────────────────────────────────────────
  const OrigXHR = window.XMLHttpRequest;
  function PatchedXHR() {
    const xhr = new OrigXHR();
    let url = '';
    let method = '';
    let sent = sync;
    let listening = false;
    const origOpen = xhr.open.bind(xhr);
    const origSend = xhr.send.bind(xhr);
    xhr.open = (m, u, ...a) => { url = u; method = String(m); return origOpen(m, u, ...a); };
    function onStateChange() {
      if (xhr.readyState !== 4 || xhr.status < 200 || xhr.status > 299) return;
      try {
        const route = captureRoute(url, method, sent);
        if (route) handleResponse(route, xhr.responseText, sent);
      } catch (_) {}
    }
    xhr.send = (...a) => {
      // Once per object: a reused XHR would otherwise gather one per request
      if (!listening) {
        listening = true;
        xhr.addEventListener('readystatechange', onStateChange);
      }
      sent = sync;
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
    const sent = sync;
    const res = await origFetch(input, init);
    // The page gets its response whatever happens here
    try {
      const route = captureRoute(input?.url || String(input), String(init?.method ?? input?.method ?? 'GET'), sent);
      if (route && res.ok) {
        res.clone().text().then(t => handleResponse(route, t, sent)).catch(() => {});
      }
    } catch (_) {}
    return res;
  };

  // ── Router ──────────────────────────────────────────────────────────────────
  function handleResponse(route, text, sent) {
    if (!isCurrent(sent)) return;   // paused while the body was read
    if (!/^[ \t\r\n]*\{/.test(text)) return;
    const data = JSON.parse(text);
    if (route.cratePickup) return handlePickup(data, route.all);
    if (route.crate) return handleCratePage(route, data);
    if (route.stashes) return handleStashes(route.stashes, data);
    if (!Array.isArray(data.list)) return;

    const { category, place } = route;
    const listed = place !== null;
    const items  = data.list.map(row => PARSERS[category](row, listed)).filter(Boolean);
    const whole  = items.length === data.list.length;

    if (!listed) {
      if (items.length) sendItems({ category, items, place });
      return;
    }

    // A row that cannot be read leaves the page without numbers: its other items
    // are saved, but it proves nothing about the list.
    const pagination = {
      current: toPage(data.current, route.page),
      last:    whole ? toCount(data.last)  : null,
      count:   whole ? toCount(data.count) : null,
      sort:    JSON.stringify([data.options?.sort ?? null, data.options?.sort_type ?? null]),
    };
    const filtered = isFilterActive(data.options);

    // Without a filter an empty list says that the whole list is empty, or, with
    // numbers that do not fit, that the scan must end.
    if (!data.list.length && filtered) return;

    sendItems({ category, items, place, pagination, filtered });
  }

  function sendItems(capture) {
    sendCapture({ type: 'GBF_ITEMS', ...capture });
  }

  function sendCapture(message) {
    // Post to window so the isolated-world bridge.js can relay to background.js.
    // chrome.runtime.sendMessage is not reliably available in MAIN world content scripts.
    window.postMessage({ __gbfRoster: true, ...message, session: sync.session }, '*');
  }

  // The stashes with their names: of both categories on the stash screen, of one in
  // the list shown when moving items. Only what is used is passed on, and
  // background.js checks it.
  function handleStashes(kind, data) {
    const found = kind === 'all' ? data.option?.container_info?.list : { [kind]: data.list };
    const lists = {};
    for (const key of ['weapon', 'summon']) {
      const list = found?.[key];
      if (!Array.isArray(list) && (kind !== 'all' || !list || typeof list !== 'object')) continue;
      lists[CATEGORY[key]] = Object.values(list).map(stash =>
        ({ id: stash?.id, type: stash?.type, name: stash?.name, no: stash?.no, number: stash?.number }));
    }
    if (Object.keys(lists).length) sendCapture({ type: 'GBF_STASHES', lists });
  }

  // The gift box uses a separate ID series. Keep its identifiers as strings.
  function giftId(value) {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
    const id = String(value);
    return /^\d{1,20}$/.test(id) ? id : null;
  }

  function handleCratePage({ category, place, page, filtered }, { list, count, last }) {
    if (!Array.isArray(list)) return;
    // More gifts than a page has: none is used, and without numbers the scan ends
    if (list.length > CRATE_PAGE_SIZE) [list, count, last] = [[], null, null];
    const groups = { weapons: [], summons: [] };
    for (const gift of list) {
      const kind = giftId(gift?.item_kind_id);
      const target = CRATE_CATEGORY[kind];
      if (!target || (category && target !== category) || toCount(gift.received_at) !== 0) continue;
      const id = giftId(toId(gift.id));
      const master = giftId(toId(gift.item_id));
      const image = giftId(toId(gift.item_image_id));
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

  // "Receive all" always answers with a list of gifts, and leaves out a list of
  // gifts it could not hand over when that crate has none.
  function handlePickup({ presents, already_received, expired_present }, all) {
    const refused = [already_received, expired_present].filter(list => !all || list !== undefined);
    if (!refused.every(list => Array.isArray(list) && !list.length)) return;
    if (all && !Array.isArray(presents)) return;
    const gifts = Array.isArray(presents) ? presents : [presents];
    if (gifts.length > MAX_PICKUP_IDS) return;
    const ids = new Set();
    for (const gift of gifts) {
      const id = giftId(toId(gift?.id));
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

  // The page a list response is for: the one asked for, or null when the response
  // names another one or something unreadable. It may leave the number out.
  function toPage(value, asked) {
    return value === undefined || toCount(value) === asked ? asked : null;
  }

  // Returns true if a meaningful in-game filter is active.
  //
  // options.filter: object of bitmask strings keyed by index.
  //   Without a filter every value is "000...", 0 or an empty list.
  //   Any other value, an empty string included, may be a filter.
  // options.rarity: '1'=N, '2'=R, '3'=SR, '4'=SSR; 0, '' / absent = no rarity filter.
  // Every inventory and stash page has a filter object with keys: without one
  // there is no telling whether the list is filtered, so it counts as filtered.
  function isFilterActive(options) {
    const f = options?.filter;
    if (!f || typeof f !== 'object' || Array.isArray(f) || !Object.keys(f).length) return true;
    // Rarity filter
    if (![undefined, null, '', '0', 0].includes(options.rarity)) return true;
    return !Object.values(f).every(v =>
      v === 0 || (typeof v === 'string' && /^0+$/.test(v)) || (Array.isArray(v) && !v.length));
  }

  // ── Values of a row ──────────────────────────────────────────────────────────
  // Each gives undefined for a value that is missing or of another kind, null
  // included. Zero, false, empty text and empty lists are values.

  // IDs are text or whole numbers; blank ones and zero are not IDs.
  function toId(value) {
    const id = typeof value === 'string' ? value
      : Number.isSafeInteger(value) && value > 0 ? String(value) : '';
    return /[^\s0]/.test(id) ? id : undefined;
  }

  function toNumber(value) {
    const n = typeof value === 'string' && value.trim() ? Number(value) : value;
    return Number.isFinite(n) ? n : undefined;
  }

  function toText(value) {
    return typeof value === 'string' || Number.isFinite(value) ? String(value) : undefined;
  }

  // Text that uses 0 for "none"
  function toLabel(value) {
    return value === 0 ? '' : toText(value);
  }

  function toFlag(value) {
    if (value === true || value === 1 || value === '1') return true;
    return value === false || value === 0 || value === '0' ? false : undefined;
  }

  // A list, or text or an object standing in for one
  function toList(value) {
    return typeof value === 'string' || (value && typeof value === 'object') ? value : undefined;
  }

  function toRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  // The fields an item gets from its row. Only what the row has goes into the
  // message: background.js keeps the saved value of every other field, and has
  // the defaults for new items.
  function pickKnown(fields) {
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  }

  // ── Parsers ──────────────────────────────────────────────────────────────────
  // Each reads one row, or gives null when it has no usable instance ID.
  // `listed` is true for inventory and stash lists: there a row without the
  // marker for "in use" is not in use, so that an old marker cannot stick.
  function parseCharacter(row, listed) {
    const param  = toRecord(row?.param);
    const master = toRecord(row?.master);
    const iid    = toId(param.id);
    if (!iid) return null;

    return pickKnown({
      instance_id:   iid,
      master_id:     toId(master.id),
      level:         toNumber(param.level),
      evolution:     toNumber(param.evolution),
      rarity:        toLabel(param.rarity) || toLabel(master.rarity),
      specialty:     toList(master.specialty),
      lb_class:      toLabel(param.lb_class),
      arousal_level: toNumber(param.arousal_level),
      active_style:  toNumber(param.style),
      has_npcaugment: toFlag(param.has_npcaugment_constant),
      is_used:       toFlag(row.is_used)   ?? (listed ? false : undefined),
      is_mypage:     toFlag(row.is_mypage) ?? (listed ? false : undefined),
      ...parseCharacterImage(param.image_id_2 === '' ? '' : toId(param.image_id_2)),
    });
  }

  // <master ID>_<art tier>, then _<costume number> or _st<style>. An empty one
  // clears what an earlier image said.
  function parseCharacterImage(image) {
    if (image === undefined) return {};
    const [, tier = '', extra = ''] = image.split('_');
    return {
      image_id_2:    image,
      art_tier:      /^\d+$/.test(tier) ? Number(tier) : 1,
      has_costume:   /^\d+$/.test(extra) && Number(extra) > 0,
      style_variant: Number(extra.match(/^st(\d+)$/)?.[1] || 0),
    };
  }

  function parseWeapon(row, listed) {
    const param  = toRecord(row?.param);
    const master = toRecord(row?.master);
    const iid    = toId(param.id);
    if (!iid) return null;

    const arousal = toRecord(param.arousal);

    // A row with every skill slot and the arousal marker is a complete one: the
    // game writes null there for an empty slot and for "no arousal"
    const complete = toFlag(arousal.is_arousal_weapon) !== undefined
      && ['skill1_image', 'skill2_image', 'skill3_image'].every(slot => slot in master);
    const orEmpty = (value, read, empty) => complete && value === null ? empty : read(value);

    return pickKnown({
      instance_id:   iid,
      master_id:     toId(master.id),
      image_id:      toId(toId(param.image_id)?.split('_')[0]),
      level:         toNumber(param.level),
      evolution:     toNumber(param.evolution),
      phase:         toNumber(param.phase),
      max_evo:       toNumber(master.max_evolution_level),
      release_max_evo: toNumber(master.release_max_evolution_level),
      skill_level:   toText(param.skill_level),
      skill1:        orEmpty(master.skill1_image, toText, ''),
      skill2:        orEmpty(master.skill2_image, toText, ''),
      skill3:        orEmpty(master.skill3_image, toText, ''),
      rarity:        toLabel(master.rarity),
      group:         toLabel(master.is_group),
      sold_price:    toText(master.sold_price),
      archaic:       toLabel(master.archaic),
      no_item_uncap: toFlag(master.can_not_upgrade_at_item),
      is_arousal:          toFlag(arousal.is_arousal_weapon),
      arousal_unlocked:    orEmpty(arousal.is_complete_condition, toFlag, false),
      arousal_battles_needed: orEmpty(arousal.release_conditions, () => battlesNeeded(arousal), 0),
      arousal_level:       orEmpty(arousal.level, toNumber, 0),
      arousal_max_level:   orEmpty(arousal.max_level, toNumber, 0),
      arousal_form:        orEmpty(arousal.form, toNumber, 0),
      arousal_form_name:   orEmpty(arousal.form_name, toText, ''),
      arousal_caution:     orEmpty(arousal.is_caution, toFlag, false),
      bonus_attack:        toNumber(param.bonus_attack),
      bonus_hp:            toNumber(param.bonus_hp),
      is_odiant:     toFlag(toRecord(param.odiant).is_odiant_weapon),
      // An empty list for a weapon that takes no bullets
      max_bullets:   Array.isArray(param.bullet) ? 0 : toNumber(toRecord(param.bullet).max_set_count),
      is_locked:     toFlag(param.is_locked),
      is_used:       toFlag(row.is_used) ?? (listed ? false : undefined),
      augment:       firstAugments(param.augment_skill_info),
    });
  }

  function battlesNeeded({ is_arousal_weapon: is, release_conditions: conditions }) {
    if (toFlag(is) === false || (Array.isArray(conditions) && !conditions.length)) return 0;
    return toNumber(conditions?.[0]?.condition_value);
  }

  function firstAugments(info) {
    if (!Array.isArray(info)) return undefined;
    if (!info.length) return [];
    return Array.isArray(info[0]) ? info[0] : undefined;
  }

  function parseSummon(row, listed) {
    const param  = toRecord(row?.param);
    const master = toRecord(row?.master);
    const iid    = toId(param.id);
    if (!iid) return null;

    return pickKnown({
      instance_id:   iid,
      master_id:     toId(master.id)?.replace(/^0+/, ''),
      level:         toNumber(param.level),
      evolution:     toNumber(param.evolution),
      phase:         toNumber(param.phase),
      quality:       toNumber(param.quality),
      rarity:        toLabel(master.rarity),
      max_evo:       toNumber(master.max_evolution_level),
      release_max_evo: toNumber(master.release_max_evolution_level),
      sold_price:    toText(master.sold_price),
      no_item_uncap: toFlag(master.can_not_upgrade_at_item),
      is_temporary:  toFlag(master.is_temporary),
      is_used:       toFlag(row.is_used)   ?? (listed ? false : undefined),
      is_mypage:     toFlag(row.is_mypage) ?? (listed ? false : undefined),
      is_locked:     toFlag(param.is_locked),
    });
  }

  const PARSERS = { characters: parseCharacter, weapons: parseWeapon, summons: parseSummon };

  console.log('[GBF Roster] Content script active ✅');
})();
