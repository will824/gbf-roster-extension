// Rows that lack fields, and rows that cannot be read

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, GAME_SENDER, VIEWER_SENDER } = require('./harness');
const { ids, entry, listPage, inventoryPath, stashPath, browseInventory } = require('./game');

const MINUTE = 60 * 1000;
const CATEGORY = { npc: 'characters', weapon: 'weapons', summon: 'summons' };
const stored = (ext, category = 'weapons') => (ext.data[category] || []).map(i => i.instance_id).sort();
const answer = (kind, rows) => ({ ...listPage(kind, rows.map((_, i) => `x${i}`), 1), list: rows });

// A row with a value other than the default in every field the parsers read
const FULL = {
  npc: {
    param: {
      id: 'i1', level: '150', evolution: 5, rarity: 4, lb_class: 'full', arousal_level: 9,
      image_id_2: '3040000000_04_st2', style: 2, has_npcaugment_constant: true,
    },
    master: { id: '3040000000', rarity: '4', specialty: ['1', '4'] },
    is_used: true, is_mypage: true,
  },
  weapon: {
    param: {
      id: 'i1', image_id: '1041234567', level: '200', evolution: '5', phase: '3', skill_level: 20,
      bonus_attack: 300, bonus_hp: 120, is_locked: '1', bullet: { max_set_count: 6 },
      odiant: { is_odiant_weapon: true }, augment_skill_info: [[{ skill_id: 2, show_value: '+6' }]],
      arousal: {
        is_arousal_weapon: true, is_complete_condition: true, release_conditions: [{ condition_value: 5 }],
        level: 12, max_level: 15, form: 2, form_name: 'Attack', is_caution: true,
      },
    },
    master: {
      id: '1040000000', rarity: '4', max_evolution_level: 5, release_max_evolution_level: 6,
      skill1_image: 'S1', skill2_image: 'S2', skill3_image: 'S3', is_group: '2', sold_price: '0',
      archaic: 'abc', can_not_upgrade_at_item: '1',
    },
    is_used: true,
  },
  summon: {
    param: { id: 'i1', image_id: '2040000000_02', level: '230', evolution: 6, phase: 2, quality: 9, is_locked: true },
    master: {
      id: '2040000000', rarity: '4', max_evolution_level: 5, release_max_evolution_level: 6, sold_price: 0,
      can_not_upgrade_at_item: true, is_temporary: true,
    },
    is_used: true, is_mypage: true,
  },
};
const SAVED = {
  npc: {
    instance_id: 'i1', master_id: '3040000000', level: 150, evolution: 5, rarity: '4', element: '',
    specialty: ['1', '4'], lb_class: 'full', arousal_level: 9, art_tier: 4, has_costume: false,
    style_variant: 2, active_style: 2, has_npcaugment: true, is_used: true, is_mypage: true,
    image_id_2: '3040000000_04_st2',
  },
  weapon: {
    instance_id: 'i1', master_id: '1040000000', image_id: '1041234567', level: 200, evolution: 5, phase: 3,
    max_evo: 5, release_max_evo: 6, skill_level: '20', element: '', skill1: 'S1', skill2: 'S2', skill3: 'S3',
    rarity: '4', group: '2', sold_price: '0', archaic: 'abc', no_item_uncap: true, is_arousal: true,
    arousal_unlocked: true, arousal_battles_needed: 5, arousal_level: 12, arousal_max_level: 15,
    arousal_form: 2, arousal_form_name: 'Attack', arousal_caution: true, bonus_attack: 300, bonus_hp: 120,
    is_odiant: true, max_bullets: 6, is_locked: true, is_used: true,
    augment: [{ skill_id: 2, show_value: '+6' }],
  },
  summon: {
    instance_id: 'i1', master_id: '2040000000', level: 230, evolution: 6, phase: 2, quality: 9, element: '',
    rarity: '4', max_evo: 5, release_max_evo: 6, sold_price: '0', no_item_uncap: true, is_temporary: true,
    is_used: true, is_mypage: true, is_locked: true,
  },
};
// What a new item gets for the fields its row does not have
const NEW = {
  npc: {
    level: 0, evolution: 0, rarity: '', element: '', specialty: [], lb_class: '', arousal_level: 1, art_tier: 1,
    has_costume: false, style_variant: 0, active_style: 1, has_npcaugment: false, is_used: false,
    is_mypage: false, image_id_2: '',
  },
  weapon: {
    image_id: '1040000000', level: 0, evolution: 0, phase: 0, max_evo: 0, release_max_evo: 0, skill_level: '1',
    element: '', skill1: '', skill2: '', skill3: '', rarity: '', group: '', sold_price: '5000', archaic: '',
    no_item_uncap: false, is_arousal: false, arousal_unlocked: false, arousal_battles_needed: 0, arousal_level: 0,
    arousal_max_level: 0, arousal_form: 0, arousal_form_name: '', arousal_caution: false, bonus_attack: 0,
    bonus_hp: 0, is_odiant: false, max_bullets: 0, is_locked: false, is_used: false, augment: [],
  },
  summon: {
    level: 0, evolution: 0, phase: 0, quality: 0, element: '', rarity: '', max_evo: 0, release_max_evo: 0,
    sold_price: '5000', no_item_uncap: false, is_temporary: false, is_used: false, is_mypage: false,
    is_locked: false,
  },
};
const OWNED_LISTS = [
  ['npc', '/party/npcs/1'], ['weapon', '/party/weapon/1'], ['summon', '/party/summon/1'],
  ['weapon', '/weapon/enhancement_materials/1'],
];
const item = (ext, kind) => {
  const { place, last_seen, ...fields } = ext.data[CATEGORY[kind]].find(i => i.instance_id === 'i1');
  return fields;
};

async function withFull(kind) {
  const ext = createExtension();
  const page = createPage(ext);
  await page.browse(inventoryPath(kind, 1), answer(kind, [FULL[kind]]));
  return { ext, page };
}

for (const kind of Object.keys(FULL)) {
  test(`a full ${kind} row is saved as before`, async () => {
    const { ext } = await withFull(kind);
    assert.deepEqual(item(ext, kind), SAVED[kind]);
  });
}

// ── Missing fields ─────────────────────────────────────────────────────────

for (const [kind, path] of OWNED_LISTS) {
  const master = FULL[kind].master.id;
  const SPARSE = {
    'only the IDs':        { param: { id: 'i1' }, master: { id: master } },
    'numeric IDs':         { param: { id: 'i1' }, master: { id: Number(master) } },
    'no master':           { param: { id: 'i1' } },
    'null everywhere':     { param: { id: 'i1', ...blank(FULL[kind].param, null) }, master: blank(FULL[kind].master, null), is_used: null, is_mypage: null },
    'nested objects empty': { param: { id: 'i1', arousal: {}, odiant: {}, bullet: {} }, master: { id: master } },
    'unusable values':     { param: { ...blank(FULL[kind].param, { a: 1 }), id: 'i1', has_npcaugment_constant: null, is_locked: null, bullet: 'x', arousal: 'x', augment_skill_info: 'x' },
      master: { id: { a: 1 }, rarity: {}, specialty: 7, max_evolution_level: 'many', skill1_image: [], sold_price: {} } },
  };
  for (const [name, row] of Object.entries(SPARSE)) {
    test(`${path}: a row with ${name} leaves the saved item as it is`, async () => {
      const { ext, page } = await withFull(kind);
      ext.clock.now += MINUTE;

      await page.browse(path, { list: [row] });

      assert.deepEqual(item(ext, kind), SAVED[kind]);
      assert.equal(ext.data[CATEGORY[kind]][0].last_seen, ext.clock.now, 'the row was not read');
    });
  }

  test(`${path}: an item first seen in a sparse row gets its values from the next full one`, async () => {
    const ext = createExtension();
    const page = createPage(ext);

    await page.browse(path, { list: [{ param: { id: 'i1' }, master: { id: master } }] });
    assert.deepEqual(item(ext, kind), { instance_id: 'i1', master_id: master, ...NEW[kind] });

    await page.browse(inventoryPath(kind, 1), answer(kind, [FULL[kind]]));
    assert.deepEqual(item(ext, kind), SAVED[kind]);
  });
}

function blank(record, value) {
  return Object.fromEntries(Object.keys(record).filter(k => k !== 'id').map(k => [k, value]));
}

test('explicit zeros, false, empty text and empty lists are saved', async () => {
  const CHANGED = {
    npc: [
      { param: { id: 'i1', level: 0, evolution: '0', lb_class: '', arousal_level: 0, style: 0, has_npcaugment_constant: false },
        master: { specialty: [] }, is_used: false, is_mypage: false },
      { level: 0, evolution: 0, lb_class: '', arousal_level: 0, active_style: 0, has_npcaugment: false, specialty: [],
        is_used: false, is_mypage: false },
    ],
    weapon: [
      { param: { id: 'i1', level: '0', phase: 0, skill_level: '0', bonus_attack: 0, bonus_hp: '0', is_locked: '0', bullet: [],
        odiant: { is_odiant_weapon: false }, augment_skill_info: [],
        arousal: { is_arousal_weapon: false, is_complete_condition: false, level: 0, max_level: 0, form: 0, form_name: '', is_caution: false } },
      master: { skill2_image: '', is_group: '', sold_price: 0, can_not_upgrade_at_item: 0 }, is_used: false },
      { level: 0, phase: 0, skill_level: '0', bonus_attack: 0, bonus_hp: 0, is_locked: false, max_bullets: 0, is_odiant: false,
        augment: [], is_arousal: false, arousal_unlocked: false, arousal_battles_needed: 0, arousal_level: 0,
        arousal_max_level: 0, arousal_form: 0, arousal_form_name: '', arousal_caution: false, skill2: '', group: '',
        sold_price: '0', no_item_uncap: false, is_used: false },
    ],
    summon: [
      { param: { id: 'i1', quality: 0, phase: '0', is_locked: false }, master: { is_temporary: false, can_not_upgrade_at_item: '0' },
        is_used: false, is_mypage: false },
      { quality: 0, phase: 0, is_locked: false, is_temporary: false, no_item_uncap: false, is_used: false, is_mypage: false },
    ],
  };
  for (const [kind, path] of OWNED_LISTS) {
    const { ext, page } = await withFull(kind);
    const [row, changes] = CHANGED[kind];

    await page.browse(path, { list: [row] });

    assert.deepEqual(item(ext, kind), { ...SAVED[kind], ...changes }, path);
  }
});

test('art tier, costume and style change together, with their image', async () => {
  const { ext, page } = await withFull('npc');
  const show = image_id_2 => page.browse('/party/npcs/1', { list: [{ param: { id: 'i1', image_id_2 } }] });
  const look = () => {
    const { art_tier, has_costume, style_variant } = item(ext, 'npc');
    return [art_tier, has_costume, style_variant];
  };

  await show('3040000000_02_7');
  assert.deepEqual(look(), [2, true, 0]);
  await show(undefined);
  assert.deepEqual(look(), [2, true, 0]);
  await show('3040000000_01');
  assert.deepEqual(look(), [1, false, 0]);
});

test('an empty character image clears the art, costume and style of the earlier one', async () => {
  const { ext, page } = await withFull('npc');
  const show = image_id_2 => page.browse('/party/npcs/1', { list: [{ param: { id: 'i1', image_id_2 } }] });
  await show('3040000000_04_17');
  assert.equal(item(ext, 'npc').has_costume, true);

  for (const absent of [undefined, null]) await show(absent);
  assert.equal(item(ext, 'npc').has_costume, true);
  await show('');
  assert.deepEqual(item(ext, 'npc'), { ...SAVED.npc, image_id_2: '', art_tier: 1, has_costume: false, style_variant: 0 });
});

test('the battles an arousal needs are read on their own', async () => {
  const { ext, page } = await withFull('weapon');
  const show = arousal => page.browse('/party/weapon/1', { list: [{ param: { id: 'i1', arousal } }] });

  await show({ release_conditions: [{ condition_value: '6' }] });
  assert.deepEqual(item(ext, 'weapon'), { ...SAVED.weapon, arousal_battles_needed: 6 });
  for (const unreadable of [undefined, null, 'x', [{}], [{ condition_value: '' }]]) await show({ release_conditions: unreadable });
  assert.equal(item(ext, 'weapon').arousal_battles_needed, 6);
  await show({ release_conditions: [] });
  assert.deepEqual(item(ext, 'weapon'), { ...SAVED.weapon, arousal_battles_needed: 0 });
});

test('in a complete weapon row null means empty, for skill slots and for arousal', async () => {
  // As the game answers for a weapon without arousal and with one skill
  const none = {
    is_arousal_weapon: false, level: null, form: null, form_name: null, is_complete_condition: false,
    release_conditions: [], max_level: null, is_caution: false,
  };
  const row = (arousal, master) => ({
    ...FULL.weapon, param: { ...FULL.weapon.param, arousal }, master: { ...FULL.weapon.master, skill2_image: null, skill3_image: null, ...master },
  });
  const cleared = {
    is_arousal: false, arousal_unlocked: false, arousal_battles_needed: 0, arousal_level: 0, arousal_max_level: 0,
    arousal_form: 0, arousal_form_name: '', arousal_caution: false, skill2: '', skill3: '',
  };
  for (const path of [inventoryPath('weapon', 1), '/party/weapon/1']) {
    for (const arousal of [none, { ...blank(none, null), is_arousal_weapon: false }]) {
      const { ext, page } = await withFull('weapon');
      await page.browse(path, answer('weapon', [row(arousal)]));
      assert.deepEqual(item(ext, 'weapon'), { ...SAVED.weapon, ...cleared });
    }
  }

  // without one of the slots, or the marker, the row is not complete
  for (const sparse of [row(none, { skill1_image: undefined }), row({ ...none, is_arousal_weapon: null })]) {
    const { ext, page } = await withFull('weapon');
    await page.browse('/party/weapon/1', { list: [sparse] });   // JSON leaves an undefined field out
    const { skill2, skill3, arousal_level, arousal_form_name } = item(ext, 'weapon');
    assert.deepEqual([skill2, skill3, arousal_level, arousal_form_name], ['S2', 'S3', 12, 'Attack']);
  }
});

test('flags are read from true, false, 0 and 1 only', async () => {
  const FLAGS = {
    npc:    { is_used: 'is_used', is_mypage: 'is_mypage' },
    weapon: { is_used: 'is_used', 'param.is_locked': 'is_locked', 'master.can_not_upgrade_at_item': 'no_item_uncap' },
    summon: { is_used: 'is_used', is_mypage: 'is_mypage', 'param.is_locked': 'is_locked', 'master.is_temporary': 'is_temporary' },
  };
  for (const [kind, path] of OWNED_LISTS) {
    for (const [from, field] of Object.entries(FLAGS[kind])) {
      const { ext, page } = await withFull(kind);
      const show = value => {
        const row = { param: { id: 'i1' }, master: {} };
        const [name, part] = from.split('.').reverse();
        (part ? row[part] : row)[name] = value;
        return page.browse(path, { list: [row] });
      };
      for (const [value, read] of [[false, false], [true, true], [0, false], [1, true], ['0', false], ['1', true]]) {
        await show(!read);
        await show(value);
        assert.equal(item(ext, kind)[field], read, `${from} ${JSON.stringify(value)}`);
        for (const malformed of [{}, [], { no: true }, '', ' ', 'false', 'yes', 2, -1, null]) await show(malformed);
        assert.equal(item(ext, kind)[field], read, `${from} after unreadable values`);
      }
    }
  }
});

test('an image never replaces a saved master ID, and a real master ID replaces a derived one', async () => {
  const ext = createExtension({ weapons: [{ instance_id: 'i1', master_id: '1234567890', element: 'fire', level: 150 }] });
  const page = createPage(ext);
  const fromImage = id => ({ param: { id, image_id: '1049999999_03' } });

  for (const path of ['/party/weapon/1', '/weapon/enhancement_materials/1', inventoryPath('weapon', 1)]) {
    await page.browse(path, answer('weapon', [fromImage('i1')]));
    const { master_id, element, level, image_id } = item(ext, 'weapon');
    assert.deepEqual([master_id, element, level, image_id], ['1234567890', 'fire', 150, '1049999999'], path);
  }

  const find = id => ext.data.weapons.find(i => i.instance_id === id);
  await page.browse('/party/weapon/1', { list: [fromImage('i2')] });
  assert.deepEqual([find('i2').master_id, find('i2').image_id], ['1049999999', '1049999999']);
  await page.browse('/party/weapon/1', { list: [{ ...fromImage('i2'), master: { id: 1040000005 } }] });
  assert.equal(find('i2').master_id, '1040000005');
});

for (const [kind, path] of [
  ['npc', inventoryPath('npc', 1)], ['weapon', inventoryPath('weapon', 1)], ['summon', inventoryPath('summon', 1)],
  ['weapon', stashPath('weapon', '1', 1)], ['summon', stashPath('summon', '1', 1)],
]) {
  test(`${path}: a missing in-use marker means the item is not in use`, async () => {
    const { ext, page } = await withFull(kind);

    await page.browse(path, answer(kind, [{ param: { id: 'i1' }, master: {} }]));

    const off = kind === 'weapon' ? { is_used: false } : { is_used: false, is_mypage: false };
    assert.deepEqual(item(ext, kind), { ...SAVED[kind], ...off });
  });
}

test('a row without a master ID counts for a scan, but makes no new item', async () => {
  const all = ids('s', 1, 30);
  const ext = createExtension();
  const page = createPage(ext);
  await browseInventory(page, 'summon', [...all, 'gone']);
  ext.clock.now += MINUTE;

  for (const n of [1, 2]) {
    const response = listPage('summon', all, n);
    response.list.forEach(row => { delete row.master; });
    await page.browse(inventoryPath('summon', n), response);
  }
  assert.deepEqual(stored(ext, 'summons'), [...all].sort());

  await page.browse('/party/summon/1', { list: [{ param: { id: 'unknown' } }] });
  assert.deepEqual(stored(ext, 'summons'), [...all].sort());
});

// ── Unreadable rows ────────────────────────────────────────────────────────

const NOT_IDS = [undefined, null, '', ' ', '\n', '0', ' 0 ', '00', 0, -1, 1.5, true, {}, [], ['5'], { toString: 'x' }];

for (const kind of Object.keys(FULL)) {
  test(`${kind}: unreadable rows are left out, and only they`, async () => {
    const ext = createExtension();
    const page = createPage(ext);
    const rows = [
      null, 7, 'x', [], {}, { param: null }, { param: 'x' },
      ...NOT_IDS.map(id => ({ ...entry(kind, 'a'), param: { ...entry(kind, 'a').param, id } })),
    ];
    const good = [entry(kind, 'good'), entry(kind, 42)];

    for (const path of [inventoryPath(kind, 1), `/party/${kind === 'npc' ? 'npcs' : kind}/1`]) {
      for (const list of [[...rows, ...good], [...good, ...rows], ...rows.map(row => [good[0], row, good[1]])]) {
        delete ext.data[CATEGORY[kind]];
        await page.browse(path, answer(kind, list));
        assert.deepEqual(stored(ext, CATEGORY[kind]), ['42', 'good'], path);
      }
    }
  });
}

test('an unusable master ID makes no item', async () => {
  const ext = createExtension();
  const page = createPage(ext);
  for (const kind of Object.keys(FULL)) {
    const rows = NOT_IDS.map((id, i) => ({ param: { id: `m${i}`, image_id: id }, master: { id } }));
    await page.browse(`/party/${kind === 'npc' ? 'npcs' : kind}/1`, { list: [...rows, entry(kind, 'good')] });
    assert.deepEqual(stored(ext, CATEGORY[kind]), ['good']);
  }
});

test('a page with an unreadable row proves nothing', async () => {
  for (const place of [n => inventoryPath('weapon', n), n => stashPath('weapon', '7', n)]) {
    for (const bad of [null, { param: { id: {} } }, { param: {} }]) {
      const ext = createExtension();
      const page = createPage(ext);
      await page.browse(place(1), listPage('weapon', ['keep', 'other'], 1));
      ext.clock.now += MINUTE;

      // the game counts one item, or two, and one row cannot be read
      for (const count of [1, 2]) {
        const response = listPage('weapon', ['other', 'x'], 1, { count, last: 1 });
        response.list[1] = bad;
        await page.browse(place(1), response);
        assert.deepEqual(stored(ext), ['keep', 'other']);
      }
      // the same page without the bad row does
      await page.browse(place(1), listPage('weapon', ['other'], 1));
      assert.deepEqual(stored(ext), ['other']);
    }
  }
});

test('the background leaves out unusable items of a message, which then proves nothing', async () => {
  const ext = createExtension({ weapons: [{ instance_id: 'keep', master_id: '1' }] });
  const message = {
    type: 'GBF_ITEMS', category: 'weapons', place: 'inventory', session: null, filtered: false,
    items: [null, 'x', { instance_id: {} }, { instance_id: ' ' }, { instance_id: 7, master_id: '1' }],
    pagination: { current: 1, last: 1, count: 1, sort: 's' },
  };

  assert.equal((await ext.send(message, GAME_SENDER)).ok, true);

  assert.deepEqual(stored(ext), ['7', 'keep']);
});

test('imports follow the same ID rule', async () => {
  const ext = createExtension();
  const bad = NOT_IDS.filter(id => id !== undefined);
  const weapons = [
    { instance_id: 7, master_id: 1040000000 }, { instance_id: 'text', master_id: '1' },
    ...bad.map(instance_id => ({ instance_id, master_id: '1' })),
    ...bad.map((master_id, i) => ({ instance_id: `m${i}`, master_id })),
  ];

  const result = await ext.send({ type: 'GBF_IMPORT', data: { type: 'gbf_roster', weapons } }, VIEWER_SENDER);

  assert.deepEqual(result, { ok: true, added: 2, existing: 0, skipped: 2 * bad.length, ignored: [] });
  assert.deepEqual(stored(ext), ['7', 'text']);
});
