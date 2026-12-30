'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage, VIEWER_SENDER } = require('./harness');
const { browseInventory, browseStash, ids } = require('./game');

const CATEGORIES = ['characters', 'weapons', 'summons'];
const item = (instance_id, extra) => ({ instance_id, master_id: '10', ...extra });
const stored = ext => (ext.data.weapons || []).map(i => i.instance_id);
const send = (ext, data) => ext.send({ type: 'GBF_IMPORT', data }, VIEWER_SENDER);
const roster = lists => ({ type: 'gbf_roster', ...lists });

test('usable items are added and the others counted', async () => {
  const ext = createExtension({ weapons: [item('mine', { level: 5 })] });

  const answer = await send(ext, roster({
    weapons: [
      item('mine', { level: 1 }),
      item('boxed', { place: 'stash:2' }),
      item('boxed', { place: 'inventory' }),
      item('odd', { place: '<b>here</b>' }),
      item(7, { master_id: 1040000000 }),
      {}, null, 'x', [],
      { instance_id: 'no master' },
      { master_id: '10' },
      item(''),
      item('empty master', { master_id: '' }),
      item({ id: 1 }),
      item('object master', { master_id: {} }),
    ],
    summons: [item('s')],
  }));

  assert.deepStrictEqual(answer, { ok: true, added: 4, existing: 2, skipped: 10, ignored: [] });
  assert.deepStrictEqual(ext.data.weapons, [
    { instance_id: 'mine', master_id: '10', level: 5 },
    { level: 0, evolution: 0, instance_id: 'boxed', master_id: '10', place: 'stash:2' },
    { level: 0, evolution: 0, instance_id: 'odd', master_id: '10', place: 'inventory' },
    { level: 0, evolution: 0, instance_id: '7', master_id: '1040000000', place: 'inventory' },
  ]);
  assert.strictEqual(ext.data.summons.length, 1);
  assert.strictEqual(ext.data.characters, undefined);
});

test('numeric fields become finite numbers or 0, text fields hold no objects', async () => {
  const ext = createExtension();

  await send(ext, roster({ weapons: [item('a', {
    level: '150', evolution: 'six', phase: {}, bonus_attack: '99', quality: null,
    skill_level: '15', element: { toString: 'x' }, rarity: [], name_from_elsewhere: 'kept',
  })] }));

  assert.deepStrictEqual(ext.data.weapons[0], {
    instance_id: 'a', master_id: '10', place: 'inventory',
    level: 150, evolution: 0, phase: 0, bonus_attack: 99, quality: 0,
    skill_level: '15', element: '', rarity: '', name_from_elsewhere: 'kept',
  });
});

test('other files are refused and save nothing', async () => {
  const ext = createExtension({ weapons: [item('mine')] });
  const good = [item('new')];
  const files = [
    null, [], 'x', 7, {},
    { type: 'gbf_database', weapons: good },
    { type: 'something', weapons: good },
    { type: null, weapons: good },
    { weapons: 'x' },
    { exported_at: '2026-01-01' },
  ];

  for (const data of files) {
    assert.deepStrictEqual(await send(ext, data), { ok: false, error: 'this is not a GBF Roster file' }, JSON.stringify(data));
  }

  assert.deepStrictEqual(stored(ext), ['mine']);
  assert.deepStrictEqual(Object.keys(ext.data), ['weapons']);
});

test('a roster file with nothing usable says so and saves nothing', async () => {
  const ext = createExtension();

  for (const [data, error] of [
    [roster({}), 'nothing usable in this file'],
    [roster({ weapons: [] }), 'nothing usable in this file'],
    [roster({ weapons: {} }), 'nothing usable in this file'],
    [roster({ weapons: [{}, null] }), 'nothing usable in this file (2 items skipped)'],
  ]) {
    assert.deepStrictEqual(await send(ext, data), { ok: false, error });
  }

  assert.deepStrictEqual(ext.data, {});
});

test('a list that is not a list is named, and the rest is imported', async () => {
  const ext = createExtension();

  const answer = await send(ext, roster({ weapons: [item('a')], summons: {} }));

  assert.deepStrictEqual(answer, { ok: true, added: 1, existing: 0, skipped: 0, ignored: ['summons'] });
});

test('a file from before the type field is accepted', async () => {
  const ext = createExtension();

  const answer = await send(ext, { weapons: [item('old')] });

  assert.strictEqual(answer.added, 1);
});

test('a failed save says it could not save', async () => {
  const ext = createExtension();
  ext.storage.failNextSet = 'disk full';

  const answer = await send(ext, roster({ weapons: [item('a')] }));

  assert.deepStrictEqual(answer, { ok: false, error: 'could not save: disk full' });
  assert.strictEqual(ext.data.weapons, undefined);
});

test('export, clear and import give back the same items', async () => {
  const ext = createExtension();
  const page = createPage(ext);
  for (const kind of ['npc', 'weapon', 'summon']) await browseInventory(page, kind, ids(kind, 1, 3));
  await browseStash(page, 'weapon', '2', ids('boxed', 1, 2));

  // What the viewer's export writes to the file
  const file = JSON.parse(JSON.stringify(roster(Object.fromEntries(CATEGORIES.map(k => [k, ext.data[k]])))));
  await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER);
  const answer = await send(ext, file);

  assert.deepStrictEqual(answer, { ok: true, added: 11, existing: 0, skipped: 0, ignored: [] });
  for (const k of CATEGORIES) assert.deepStrictEqual(ext.data[k], file[k], k);
  assert.strictEqual(ext.data.weapons.filter(i => i.place === 'stash:2').length, 2);
});

test('a value that is not text or a number never stops an import', async () => {
  const ext = createExtension();
  const poison = { toString: 'x', valueOf: 'x' };

  const answer = await send(ext, roster({ weapons: [
    item('a', { level: poison, evolution: true, phase: [5], last_seen: {}, rarity: true, group: ['2'] }),
    item(poison),
    item('b', { master_id: poison }),
    item('c'),
  ] }));

  assert.deepStrictEqual(answer, { ok: true, added: 2, existing: 0, skipped: 2, ignored: [] });
  assert.deepStrictEqual(ext.data.weapons[0], {
    instance_id: 'a', master_id: '10', place: 'inventory',
    level: 0, evolution: 0, phase: 0, last_seen: 0, rarity: '', group: '',
  });
});

test('augments keep only entries whose ID and value can be shown', async () => {
  const ext = createExtension();

  await send(ext, roster({ weapons: [
    item('a', { augment: [
      { skill_id: 1588, show_value: '+3', image: 'kept' },
      { skill_id: { toString: 'x' }, show_value: ['10%'] },
      null, 'x', [1],
    ] }),
    item('b', { augment: { length: { toString: 'x' } } }),
  ] }));

  assert.deepStrictEqual(ext.data.weapons[0].augment, [
    { skill_id: 1588, show_value: '+3', image: 'kept' },
    { skill_id: '', show_value: '' },
  ]);
  assert.deepStrictEqual(ext.data.weapons[1].augment, []);
});

test('a saved item with an unusable ID does not stop an import', async () => {
  const ext = createExtension({ weapons: [{ instance_id: { toString: 'x' } }, item('mine')] });

  const answer = await send(ext, roster({ weapons: [item('mine'), item('new')] }));

  assert.deepStrictEqual(answer, { ok: true, added: 1, existing: 1, skipped: 0, ignored: [] });
  assert.strictEqual(ext.data.weapons.length, 3);
});
