// ── GBF Roster — Team Suggester ─────────────────────────────────────────────
// Pure scoring rules: no DOM, no storage, no network, no randomness.
// The same roster and options always give the same answer.
//
// Everything is looked up by master_id, the same ID used for portraits, so each
// version of a character or weapon has its own tags and its own score.
//
// Weapon damage follows the usual frame formula: skills in one frame add up,
// and the frames multiply. Values come from data/fire-tags.json plus the tables
// below. Scores only rank your own options; they are not in-game damage.

(function (root) {
  'use strict';

  // ── Skill values (%) by skill level ────────────────────────────────────────
  // Points between two listed levels are interpolated.
  const ATK = {
    small:   { 1: 1, 10: 10, 15: 12,   20: 13 },
    medium:  { 1: 3, 10: 12, 15: 14.5, 20: 16 },
    big:     { 1: 6, 10: 15, 15: 18,   20: 20 },
    big2:    { 1: 7, 10: 16, 15: 20,   20: 22 },
    big3:    { 1: 8, 10: 17, 15: 22,   20: 22 },
    massive: { 1: 9, 10: 18, 15: 23,   20: 25.5 },
    huge:    { 1: 12, 10: 25, 15: 33,  20: 37 },
  };
  const HP = {
    small:  { 1: 3, 10: 12, 15: 14, 20: 14 },
    medium: { 1: 6, 10: 15, 15: 17, 20: 17 },
    big:    { 1: 9, 10: 18, 15: 21, 20: 21 },
  };
  const CRIT = {
    small:  { 1: 1, 10: 2, 15: 3,   20: 3 },
    medium: { 1: 2, 10: 5, 15: 6.5, 20: 7.5 },
    big:    { 1: 4, 10: 8, 15: 10,  20: 11 },
  };
  // Stamina and Enmity at SLv15, by remaining HP. 'small' Stamina is an estimate.
  const STAMINA = {
    small:  { 100: 6.4, 75: 3.5, 50: 2.1 },
    medium: { 100: 9.6, 75: 5.3, 50: 3.1 },
    big:    { 100: 15,  75: 7.7, 50: 3.8 },
  };
  const ENMITY = {
    small:  { 100: 0, 75: 2.63, 50: 7 },
    medium: { 100: 0, 75: 3.75, 50: 10 },
    big:    { 100: 0, 75: 4.69, 50: 12.5 },
  };
  const PROGRESSION_PER_TURN = { small: 0.5, medium: 0.8, big: 1.2 };
  const PROGRESSION_CAP      = { small: 7,   medium: 10,  big: 15 };

  // ── Model assumptions ──────────────────────────────────────────────────────
  // Change these to retune the ranking. They set how much raw attack is worth
  // against damage cap and flat bonus damage.
  const ASSUME = {
    baseAttack:   40000,
    bossDefense:  12.5,     // Exo boss defense 25, halved by Defense Down
    skillRatio:   7,        // a typical 7x damage skill
    skillCap:     600000,
    normalCap:    440000,
    weakness:     50,       // Fire against Wind
    backRowBonus: 3,        // score added when picking the back row, for skills that work from there
    turns:        5,        // turn used for skills that grow each turn
    hpWeight:     0.15,     // small bonus for HP, so grids survive full auto
    helperAura:   { omega: 140, primal: 150 },
  };
  const CAPS = { skillCap: 100, capAll: 20, suppAll: 100000, suppSkill: 200000, element: 75, voltage: 80, primalBoost: 90,
    convergence: 80 };      // Lord of Flames: guides stop at two copies, so more add nothing here
  const LIMIT_ONE = new Set(['dark opus', 'ultima', 'draconic', 'draconicprovenance']);

  const SUMMONS = {
    omega:  { id: '2040034000', name: 'Colossus Omega', aura: { 0: 50, 3: 100, 4: 120, 5: 140 }, levels: { 230: 150, 240: 160, 250: 170 } },
    primal: { id: '2040094000', name: 'Agni',           aura: { 0: 80, 3: 120, 4: 140, 5: 150 }, levels: { 250: 170 } },
  };

  // ── Helpers ────────────────────────────────────────────────────────────────
  function at(table, slv) {
    const points = Object.keys(table).map(Number).sort((a, b) => a - b);
    if (slv <= points[0]) return table[points[0]];
    for (let i = 1; i < points.length; i++) {
      if (slv <= points[i]) {
        const [x0, x1] = [points[i - 1], points[i]];
        return table[x0] + (table[x1] - table[x0]) * (slv - x0) / (x1 - x0);
      }
    }
    return table[points[points.length - 1]];
  }
  // For skills whose value is only known at SLv15.
  const scale15 = slv => Math.min(1, (slv + 5) / 20);
  const softCap = (raw, cap) => cap * (1 - Math.exp(-raw / cap));
  const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const normId = id => String(Number(id));

  function auraOf(kind, summons) {
    const s = SUMMONS[kind];
    const owned = (summons || []).filter(x => normId(x.master_id) === s.id);
    if (!owned.length) return 0;
    const best = owned.reduce((a, b) => (b.evolution - a.evolution || b.level - a.level) > 0 ? b : a);
    let aura = 0;
    Object.keys(s.aura).map(Number).sort((a, b) => a - b).forEach(u => { if (best.evolution >= u) aura = s.aura[u]; });
    Object.keys(s.levels).map(Number).sort((a, b) => a - b).forEach(l => { if (best.level >= l) aura = Math.max(aura, s.levels[l]); });
    return aura;
  }

  function isUnlocked(effect, item) {
    if (effect.min_level && item.level < effect.min_level) return false;
    if (effect.min_uncap && item.evolution < effect.min_uncap) return false;
    if (effect.min_slv && Number(item.skill_level) < effect.min_slv) return false;
    return true;
  }

  // Unlocked, and the conditions that depend on the rest of the grid are met.
  function isActive(e, item, grid) {
    if (!isUnlocked(e, item)) return false;
    if (e.needs_aura && grid.topAura < e.needs_aura) return false;
    if (e.effect === 'four_of_type' && grid.maxType < 4) return false;
    return true;
  }

  // ── Grid scoring ───────────────────────────────────────────────────────────
  function scoreGrid(grid, opts) {
    const sum = { primal: {}, omega: {}, ex: {}, none: {} };
    const add = (frame, key, v) => { sum[frame][key] = (sum[frame][key] || 0) + v; };
    const get = (frame, key) => sum[frame][key] || 0;
    const typeCount = {}, seriesCount = {};
    let omegaWeapons = 0;
    grid.forEach(w => {
      typeCount[w.tag.type] = (typeCount[w.tag.type] || 0) + 1;
      seriesCount[w.tag.series] = (seriesCount[w.tag.series] || 0) + 1;
      if (w.tag.effects.some(e => e.frame === 'omega')) omegaWeapons++;
    });

    // Aura boosts first, because other effects depend on the total.
    let primalBoost = 0, omegaBoost = 0;
    grid.forEach(w => w.tag.effects.forEach(e => {
      if (!isUnlocked(e, w.item)) return;
      if (e.effect === 'primal_boost') primalBoost += e.value;
      if (e.effect === 'omega_boost')  omegaBoost  += e.value;
    }));
    const aura = {
      primal: opts.aura.primal + Math.min(primalBoost, CAPS.primalBoost),
      omega:  opts.aura.omega + omegaBoost,
    };
    const boosted = frame => frame === 'primal' ? 1 + aura.primal / 100 : frame === 'omega' ? 1 + aura.omega / 100 : 1;
    const topAura = Math.max(aura.primal, aura.omega);
    const maxType = Math.max(0, ...Object.values(typeCount));

    let voltage = 0, convergence = 0, capKey = 0, seraphic = 0;
    grid.forEach(w => {
      const slv = Number(w.item.skill_level) || 1;
      w.tag.effects.forEach(e => {
        if (!isActive(e, w.item, { topAura, maxType })) return;
        const flat = (e.value || 0) * scale15(slv);
        switch (e.effect) {
          case 'atk':              add(e.frame, 'atk', at(ATK[e.tier], slv)); break;
          case 'atk_flat':         add('ex', 'atk', e.value); break;
          case 'hp':               add(e.frame, 'hp', at(HP[e.tier] || HP.big, slv)); break;
          case 'hp_loss':          add('none', 'hp', -e.value); break;
          case 'crit':             add(e.frame, 'crit', at(CRIT[e.tier] || CRIT.big, slv)); break;
          case 'crit_flat':        add('none', 'crit', flat); break;
          case 'stamina':          add(e.frame, 'stamina', STAMINA[e.tier][opts.hp] * scale15(slv)); break;
          case 'enmity':           add(e.frame, 'enmity',  ENMITY[e.tier][opts.hp] * scale15(slv)); break;
          case 'multiattack':      add('none', 'multi', { small: 2, medium: 4, big: 6 }[e.tier] || 6); break;
          case 'progression':      add(e.frame, 'element', Math.min(PROGRESSION_PER_TURN[e.tier] * ASSUME.turns, PROGRESSION_CAP[e.tier]) * scale15(slv)); break;
          case 'progression_flat': add('none', 'element', e.value * ASSUME.turns / 10); break;
          case 'preemptive':       add('none', 'element', flat); break;
          case 'seraphic':         seraphic = Math.max(seraphic, e.value); break;
          case 'skill_cap':        add(e.frame, 'skillCap', slv >= 20 && e.value === 20 ? 20 : e.value === 20 ? Math.min(slv, 20) : flat); break;
          case 'pendulum':         capKey = Math.max(capKey, 1); break;
          case 'gauph':            capKey = Math.max(capKey, 1); if (w.item.evolution >= 5) add('none', 'capAll', 10); break;
          case 'normal_cap':       add('none', 'normalCap', flat); break;
          case 'cap_all':          add('none', 'capAll', flat); break;
          case 'supp_all':         add('none', 'suppAll', flat); break;
          case 'crit_supp':        add('none', 'critSupp', flat); break;
          case 'skill_supp':       add(e.frame, 'suppSkill', flat); break;
          case 'normal_supp':      add('none', 'suppNormal', flat); break;
          case 'echo':             add(e.frame, 'echo', flat); break;
          case 'per_type':         voltage += e.value * typeCount[w.tag.type]; break;
          case 'per_series':       add('ex', 'atk', e.value * seriesCount[e.series]); break;
          case 'four_of_type':     convergence += e.value; add('none', 'capAll', e.cap_all); break;
          case 'per_omega':        add('ex', 'atk', flat * omegaWeapons); add('none', 'capAll', e.cap_all * scale15(slv) * omegaWeapons); break;
        }
      });
    });

    const both = key => get('primal', key) * boosted('primal') + get('omega', key) * boosted('omega') + get('none', key);
    const p = v => 1 + v / 100;

    const critRate = Math.min(100, both('crit'));
    const element  = Math.min(CAPS.element, both('element'));
    const attack =
        p(get('primal', 'atk') * boosted('primal'))
      * p(get('omega', 'atk') * boosted('omega'))
      * p(get('ex', 'atk') + Math.min(voltage, CAPS.voltage) + Math.min(convergence, CAPS.convergence))
      * p(get('primal', 'stamina') * boosted('primal')) * p(get('omega', 'stamina') * boosted('omega'))
      * p(get('primal', 'enmity')  * boosted('primal')) * p(get('omega', 'enmity')  * boosted('omega'))
      * p(ASSUME.weakness + element)
      * p(critRate / 2);

    const capAll  = Math.min(CAPS.capAll, get('none', 'capAll'));
    const suppAll = Math.min(CAPS.suppAll, get('none', 'suppAll') + get('none', 'critSupp') * critRate / 100);
    const base    = ASSUME.baseAttack / ASSUME.bossDefense * attack;

    let damage;
    if (opts.mode === 'normal') {
      const cap = ASSUME.normalCap * p(capAll) * p(get('none', 'normalCap') + capKey * 10);
      damage = (softCap(base, cap) * p(seraphic) * p(both('echo')) + suppAll + get('none', 'suppNormal'))
             * p(Math.min(60, get('none', 'multi') * 2));
    } else {
      const arts = Math.min(CAPS.skillCap, both('skillCap')) + capKey * 50;
      const cap  = ASSUME.skillCap * p(capAll) * p(arts);
      damage = softCap(base * ASSUME.skillRatio, cap) * p(seraphic) + suppAll + Math.min(CAPS.suppSkill, both('suppSkill'));
    }
    const hp = Math.max(-50, both('hp'));
    return { score: damage * Math.pow(p(hp), ASSUME.hpWeight), attack, critRate, hp, capAll, aura, topAura, maxType };
  }

  // ── Grid search ────────────────────────────────────────────────────────────
  function allowed(grid, w) {
    if (grid.includes(w)) return false;
    if (LIMIT_ONE.has(w.tag.series)) {
      const group = s => s.startsWith('draconic') ? 'draconic' : s;
      if (grid.some(g => group(g.tag.series) === group(w.tag.series))) return false;
    }
    return true;
  }

  function fillGrid(seed, pool, opts) {
    // With nothing of the main-hand type, leave that slot free: only nine others fit.
    const slots = opts.mainType && !pool.some(w => w.tag.type === opts.mainType) ? 9 : 10;
    const need = Math.min(slots, pool.length);
    let grid = seed.slice();
    const mainOk = g => !opts.mainType || g.some(w => w.tag.type === opts.mainType);
    const evaluate = g => scoreGrid(g, opts).score;

    while (grid.length < need) {
      let best = null, bestScore = -Infinity;
      const tried = new Set();
      for (const w of pool) {
        if (!allowed(grid, w) || tried.has(w.key)) continue;
        tried.add(w.key);
        const s = evaluate([...grid, w]);
        if (s > bestScore) { best = w; bestScore = s; }
      }
      if (!best) break;
      grid.push(best);
    }
    // Swap one weapon at a time until nothing improves.
    let score = evaluate(grid);
    for (let round = 0; round < 25; round++) {
      let swap = null;
      for (let i = 0; i < grid.length; i++) {
        const rest = grid.filter((_, j) => j !== i);
        const tried = new Set([grid[i].key]);
        for (const w of pool) {
          if (!allowed(rest, w) || tried.has(w.key)) continue;
          tried.add(w.key);
          const next = [...rest, w];
          if (mainOk(grid) && !mainOk(next)) continue;
          const s = evaluate(next);
          if (s > score * 1.000001) { score = s; swap = next; }
        }
      }
      if (!swap) break;
      grid = swap;
    }
    return { grid, score };
  }

  // A grid holds ten weapons, so more than ten copies of one are never useful.
  function buildPool(weapons, data) {
    const pool = [], unscored = [], copies = {};
    weapons.forEach(item => {
      const tag = data.weapons[normId(item.master_id)];
      if (!tag || !tag.effects.length) { if (tag) unscored.push(item); return; }
      // Copies with the same key score the same, so the search tries only one of them.
      pool.push({ item, tag, key: [normId(item.master_id), item.level, item.evolution, item.skill_level].join('/') });
    });
    pool.sort((a, b) => byId(a.item.master_id, b.item.master_id)
      || b.item.level - a.item.level || Number(b.item.skill_level) - Number(a.item.skill_level)
      || byId(a.item.instance_id, b.item.instance_id));
    return {
      pool: pool.filter(w => { const k = w.item.master_id; copies[k] = (copies[k] || 0) + 1; return copies[k] <= 10; }),
      unscored,
    };
  }

  function suggestGrid(roster, data, options) {
    const base = { mode: 'skill', hp: 75, mainType: '', strategy: 'auto', ...options };
    const { pool, unscored } = buildPool(roster.weapons || [], data);
    if (!pool.length) return { weapons: [], unscored, warnings: ['No tagged Fire weapons in your roster yet.'] };

    const own = { omega: auraOf('omega', roster.summons), primal: auraOf('primal', roster.summons) };
    const kinds = base.strategy === 'auto' ? ['omega', 'primal'] : [base.strategy];
    let best = null;
    kinds.forEach(kind => {
      const aura = { omega: 0, primal: 0 };
      aura[kind] = own[kind] + ASSUME.helperAura[kind];
      const opts = { ...base, aura, kind };
      // Starting points: empty, the weapon type picked for the main hand, and
      // weapons that only pay off as a set.
      const seeds = [[]];
      const firstOfType = {};
      pool.forEach(w => {
        if (w.tag.effects.some(e => ['per_type', 'four_of_type', 'omega_boost', 'primal_boost', 'per_omega'].includes(e.effect))
            && !firstOfType[w.item.master_id]) {
          firstOfType[w.item.master_id] = true;
          seeds.push([w]);
          // Weapons that need four of one type: also start from the four best of each type
          if (w.tag.effects.some(e => e.effect === 'four_of_type')) {
            [...new Set(pool.map(x => x.tag.type))].sort().forEach(type => {
              const mates = pool.filter(x => x !== w && x.tag.type === type && !LIMIT_ONE.has(x.tag.series))
                .map(x => ({ x, s: scoreGrid([x], opts).score })).sort((a, b) => b.s - a.s)
                .slice(0, w.tag.type === type ? 3 : 4).map(m => m.x);
              if (mates.length + (w.tag.type === type ? 1 : 0) >= 4) seeds.push([w, ...mates]);
            });
          }
        }
      });
      const mains = base.mainType ? pool.filter(w => w.tag.type === base.mainType) : [];
      const starts = mains.length
        ? seeds.flatMap(s => s.some(w => w.tag.type === base.mainType) ? [s]
            : [[mains.map(m => ({ m, s: scoreGrid([m], opts).score })).sort((a, b) => b.s - a.s)[0].m, ...s]])
        : seeds;
      starts.forEach(seed => {
        const r = fillGrid(seed, pool, opts);
        if (!best || r.score > best.score * 1.000001) best = { ...r, opts };
      });
    });

    const { grid, opts } = best;
    const detail = scoreGrid(grid, opts);
    const picks = grid.map(w => {
      const without = scoreGrid(grid.filter(x => x !== w), opts).score;
      return { ...w, share: (detail.score / without - 1) * 100, reasons: w.tag.effects.map(e => describe(e, w.item, detail)) };
    });
    const mains = picks.filter(w => !base.mainType || w.tag.type === base.mainType);
    const mainPick = mains.length
      ? mains.slice().sort((a, b) => (b.tag.main_hand ? 1 : 0) - (a.tag.main_hand ? 1 : 0) || b.share - a.share)[0] : null;
    picks.sort((a, b) => (b === mainPick) - (a === mainPick) || b.share - a.share || byId(a.item.instance_id, b.item.instance_id));

    const warnings = [];
    const summon = SUMMONS[opts.kind];
    if (!own[opts.kind]) warnings.push(`${summon.name} isn't in your saved summons, so this counts only a helper's.`);
    if (base.mainType && !mains.length) warnings.push('You have no tagged Fire weapon of that type, so the main hand is left for you to fill.');
    if (picks.some(w => w.tag.effects.some(e => ['pendulum', 'gauph'].includes(e.effect))))
      warnings.push(base.mode === 'normal'
        ? 'Dark Opus and Ultima are scored with the normal attack cap key. Check that yours has it.'
        : 'Dark Opus and Ultima are scored with the skill damage cap key. Check that yours has it.');
    if (picks.some(w => w.tag.effects.some(e => e.estimate))) warnings.push('Some values marked with ~ are estimates.');
    return { weapons: picks, main: mainPick, kind: opts.kind, summon: summon.name, detail, unscored, warnings, options: base };
  }

  // Short plain-language reason for one skill
  const FRAME_LABEL = { primal: 'Primal', omega: 'Omega', ex: 'EX', none: '' };
  function describe(e, item, grid) {
    const f = FRAME_LABEL[e.frame] ? FRAME_LABEL[e.frame] + ' ' : '';
    const n = v => Number(v).toLocaleString('en-US');
    const names = {
      atk: `${f}attack`, atk_flat: 'EX attack', hp: 'HP', hp_loss: `HP -${e.value}%`, crit: `${f}critical`, crit_flat: 'Critical',
      stamina: `${f}Stamina`, enmity: `${f}Enmity`, multiattack: 'Multiattack',
      progression: 'Grows each turn', progression_flat: 'Grows each turn', preemptive: 'First 8 turns',
      seraphic: `+${e.value}% to Wind foes`, skill_cap: 'Skill damage cap', pendulum: 'Cap key', gauph: 'Cap key',
      normal_cap: 'Normal attack cap', cap_all: 'Damage cap', supp_all: `+${n(e.value)} damage`,
      crit_supp: `+${n(e.value)} on critical`, skill_supp: `+${n(e.value)} skill damage`, normal_supp: `+${n(e.value)} normal damage`,
      echo: 'Bonus damage', per_type: 'Per same weapon type', per_series: 'Per Epic weapon',
      four_of_type: '4 of one type', per_omega: 'Per Omega weapon', omega_boost: `Omega skills +${e.value}%`, primal_boost: `Primal skills +${e.value}%`,
    };
    const off = !isUnlocked(e, item) ? 'locked' : !isActive(e, item, grid) ? 'inactive' : '';
    return { text: (e.estimate ? '~ ' : '') + (names[e.effect] || e.effect), off };
  }

  // ── Character scoring ──────────────────────────────────────────────────────
  const GRADE = { SS: 4, S: 3, A: 2, B: 1, C: 0, D: -1 };
  const TAG_LABEL = {
    skill_damage: 'Skill damage', auto_skill_damage: 'Automatic damage', team_skill_damage_up: 'Raises team skill damage',
    normal_attacks: 'Normal attacks', charge_attack: 'Charge attacks', team_buff: 'Team buffs', def_down: 'Defense down',
    dispel: 'Dispel', heal: 'Healing', shield_or_cut: 'Shield or damage cut', back_row: 'Works from the back row',
  };
  const WEIGHTS = {
    skill:  { auto_skill_damage: 1.5, team_skill_damage_up: 2.5, normal_attacks: -2.5, charge_attack: -0.5, team_buff: 0.5, def_down: 1, dispel: 0.5, heal: 0.5, shield_or_cut: 0.5 },
    normal: { auto_skill_damage: 0.5, team_skill_damage_up: 0.5, normal_attacks: 2.5,  charge_attack: -0.5, team_buff: 1,   def_down: 1, dispel: 0.5, heal: 0.5, shield_or_cut: 0.5 },
  };

  function scoreCharacter(item, tag, mode) {
    const w = WEIGHTS[mode] || WEIGHTS.skill;
    let s = (tag.rating - 8) * 1.5 + (GRADE[tag.grades.full_auto] || 0) * 0.8;
    if (mode !== 'normal') s += Math.min(3, tag.damage_skills) * 1.2;
    tag.tags.forEach(t => { s += w[t] || 0; });
    // How raised your own copy is
    s += Math.max(-4, Math.min(1.5, (item.level - 80) / 15));
    if (item.has_npcaugment) s += 0.5;
    if (item.arousal_level > 1) s += Math.min(1, item.arousal_level / 10);
    return s;
  }

  function scoreFront(team, mode) {
    const has = t => team.filter(c => c.tag.tags.includes(t)).length;
    let s = team.reduce((a, c) => a + c.score, 0);
    if (has('def_down')) s += 2;
    if (has('heal') || has('shield_or_cut')) s += 1.5;
    if (has('dispel')) s += 0.5;
    if (mode !== 'normal') {
      const dealers = team.filter(c => c.tag.damage_skills >= 2).length;
      s += has('team_skill_damage_up') * Math.max(0, dealers - 1);
      // Characters whose bonus needs many skill hits want other hitters beside them
      if (team.some(c => c.tag.needs_skill_hits)) s += dealers >= 3 ? 1.5 : dealers === 2 ? 0 : -1.5;
    }
    return s;
  }

  function suggestTeam(roster, data, options) {
    const mode = options?.mode || 'skill';
    const pool = [], untagged = [];
    (roster.characters || []).forEach(item => {
      const tag = data.characters[normId(item.master_id)];
      if (!tag) return;
      if (!tag.tags) { untagged.push({ item, tag }); return; }
      pool.push({ item, tag, score: scoreCharacter(item, tag, mode) });
    });
    pool.sort((a, b) => b.score - a.score || byId(a.item.master_id, b.item.master_id));
    // Two versions of the same character can't share a party, so keep teams to one of each.
    const distinct = list => new Set(list.map(c => c.tag.base)).size === list.length;
    const top = pool.slice(0, 24);
    let best = null;
    for (let a = 0; a < top.length; a++)
      for (let b = a + 1; b < top.length; b++)
        for (let c = b + 1; c < top.length; c++) {
          const team = [top[a], top[b], top[c]];
          if (!distinct(team)) continue;
          const s = scoreFront(team, mode);
          if (!best || s > best.s + 1e-9) best = { s, team };
        }
    const front = best ? best.team : top.filter((c, i) => top.findIndex(x => x.tag.base === c.tag.base) === i).slice(0, 3);
    const back = [];
    const backScore = c => c.score + (c.tag.tags.includes('back_row') ? ASSUME.backRowBonus : 0);
    pool.filter(c => !front.includes(c))
      .sort((a, b) => backScore(b) - backScore(a))
      .forEach(c => { if (back.length < 2 && distinct([...front, ...back, c])) back.push(c); });
    const others = pool.filter(c => !front.includes(c) && !back.includes(c)).slice(0, 6);
    return { front, back, others, untagged };
  }

  const api = { suggestGrid, suggestTeam, scoreGrid, scoreCharacter, auraOf, TAG_LABEL, ASSUME };
  root.GBFSuggester = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
