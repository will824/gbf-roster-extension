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

  // ── XHR Intercept ───────────────────────────────────────────────────────────
  const OrigXHR = window.XMLHttpRequest;
  function PatchedXHR() {
    const xhr = new OrigXHR();
    let url = '';
    const origOpen = xhr.open.bind(xhr);
    const origSend = xhr.send.bind(xhr);
    xhr.open = (m, u, ...a) => { url = u; return origOpen(m, u, ...a); };
    xhr.send = (...a) => {
      xhr.addEventListener('readystatechange', () => {
        if (xhr.readyState === 4 && xhr.status === 200) {
          try { handleResponse(url, xhr.responseText); } catch (_) {}
        }
      });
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
    const url = typeof input === 'string' ? input : input?.url || '';
    res.clone().text().then(t => { try { handleResponse(url, t); } catch (_) {} });
    return res;
  };

  // ── Router ──────────────────────────────────────────────────────────────────
  function handleResponse(url, text) {
    if (!text || text[0] !== '{') return;
    const data = JSON.parse(text);
    if (!Array.isArray(data.list) || data.list.length === 0) return;

    const el   = elementFromOptions(data.options);
    const type = data.options?.tpl_type || '';

    const pagination = {
      current: data.current || 0,
      last:    data.last    || 0,
      total:   data.count   || 0,
      type,
    };

    const filtered = isFilterActive(data.options);

    if      (type === 'npc'    || url.includes('npc'))    sendItems('characters', parseCharacters(data.list, el), pagination, filtered);
    else if (type === 'weapon' || url.includes('weapon')) sendItems('weapons',    parseWeapons(data.list, el),    pagination, filtered);
    else if (type === 'summon' || url.includes('summon')) sendItems('summons',    parseSummons(data.list, el),    pagination, filtered);
    else {
      const img = String(data.list[0].param?.image_id || data.list[0].master?.id || '');
      if      (img.startsWith('304')) sendItems('characters', parseCharacters(data.list, el), pagination, filtered);
      else if (img.startsWith('104')) sendItems('weapons',    parseWeapons(data.list, el),    pagination, filtered);
      else if (img.startsWith('204')) sendItems('summons',    parseSummons(data.list, el),    pagination, filtered);
    }
  }

  function sendItems(category, items, pagination, filtered) {
    if (!items.length) return;
    if (!syncEnabled) return;  // paused by user
    // Post to window so the isolated-world bridge.js can relay to background.js.
    // chrome.runtime.sendMessage is not reliably available in MAIN world content scripts.
    window.postMessage({ __gbfRoster: true, type: 'GBF_ITEMS', category, items, pagination, filtered: !!filtered }, '*');
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────
  // filter["6"] is the reliable 6-element bitmask; filter["5"] is a default constant.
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
  function isFilterActive(options) {
    if (!options) return false;
    // Rarity filter
    if (options.rarity && options.rarity !== '0' && options.rarity !== '') return true;
    // Any filter key with a non-zero digit
    const f = options.filter;
    if (f && Object.values(f).some(v => /[^0]/.test(String(v)))) return true;
    return false;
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

  // Keeps the skill fields the game sends for this copy of a weapon, apart from
  // the ones already saved. Dark Opus, Ultima and Draconic keys should be in here
  // if the inventory list includes them.
  function skillFields(param) {
    const out = {};
    Object.entries(param || {}).forEach(([k, v]) => {
      if (!/skill/i.test(k) || k === 'skill_level' || k === 'augment_skill_info') return;
      if (v === null || v === '' || typeof v === 'object') return;
      out[k] = v;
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
        image_variant: rawImg.split('_').slice(1).join('_'),
        skill_fields:  skillFields(w.param),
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

  console.log('[GBF Roster] Content script active ✅');
})();
