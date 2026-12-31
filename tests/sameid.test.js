// A number and its text are the same ID

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, VIEWER_SENDER } = require('./harness');
const { entry, listPage, inventoryPath, stashPath, browseInventory } = require('./game');

const MINUTE = 60 * 1000;
const byId = (ext, category = 'weapons') => ext.data[category].map(({ instance_id, place, level }) => [instance_id, place, level]);
const saved = (instance_id, extra) => ({ instance_id, master_id: '1040000000', place: 'inventory', level: 90, last_seen: 1, ...extra });
const CATEGORY = { npc: 'characters', weapon: 'weapons', summon: 'summons' };

test('a captured item updates the one saved under a numeric ID, in its place', async () => {
  for (const [kind, path] of [['npc', '/party/npcs/1'], ['weapon', '/party/weapon/1'], ['summon', '/party/summon/1']]) {
    const place = kind === 'npc' ? 'inventory' : 'stash:7';
    const ext = createExtension({ [CATEGORY[kind]]: [saved(42, { place, rarity: '4' })] });

    await createPage(ext).browse(path, { list: [{ ...entry(kind, 42), param: { id: 42, level: '95' } }] });

    assert.deepEqual(byId(ext, CATEGORY[kind]), [['42', place, 95]]);
    assert.equal(ext.data[CATEGORY[kind]][0].rarity, '4');
  }
});

test('a full scan keeps items saved under numeric IDs and removes only the missing one', async () => {
  for (const path of [inventoryPath('weapon', 1), stashPath('weapon', '7', 1)]) {
    const place = path.includes('container') ? 'stash:7' : 'inventory';
    const ext = createExtension({ weapons: [1, 2, 3].map(id => saved(id, { place, note: id })) });
    ext.clock.now += MINUTE;

    await createPage(ext).browse(path, listPage('weapon', [1, 3], 1));

    assert.deepEqual(ext.data.weapons.map(i => [i.instance_id, i.note]), [['1', 1], ['3', 3]]);
  }
});

test('saved duplicates become one item at the next save, with its place and details', async () => {
  // As 1.2.0 left them: a party list added a second copy, with defaults, to the inventory
  const real = saved(42, { place: 'stash:7', image_id: '1041111111', evolution: 5, skill_level: '15', sold_price: '0', is_locked: true, note: 'x' });
  const copy = {
    instance_id: '42', master_id: '1040000000', place: 'inventory', level: 0, evolution: 0, skill_level: '1',
    image_id: '1040000000', sold_price: '5000', is_locked: false, rarity: '4', last_seen: 9,
  };
  for (const weapons of [[real, saved('b'), copy], [copy, saved('b'), real]]) {
    const ext = createExtension({ weapons });

    await createPage(ext).browse('/party/weapon/1', { list: [entry('weapon', 'other')] });

    assert.deepEqual(ext.data.weapons.map(i => i.instance_id), ['42', 'b', 'other']);
    assert.deepEqual(ext.data.weapons[0], {
      instance_id: '42', master_id: '1040000000', place: 'stash:7', image_id: '1041111111', level: 90, evolution: 5, skill_level: '15',
      sold_price: '0', is_locked: true, note: 'x', rarity: '4', last_seen: 9,
    });
  }
});

test('of two duplicates in different stashes the one seen last says where', async () => {
  const ext = createExtension({ weapons: [
    saved(5, { place: 'stash:1', last_seen: 20 }), saved('5', { place: 'stash:2', last_seen: 10, level: 80 }),
  ] });
  await createPage(ext).browse('/party/weapon/1', { list: [entry('weapon', 'other')] });
  assert.deepEqual(byId(ext)[0], ['5', 'stash:1', 90]);
});

test('an import does not add an item saved under the other form, and merges duplicates', async () => {
  const ext = createExtension({ weapons: [saved(42), saved('42', { place: 'stash:1' }), saved('7')] });
  const weapons = [saved('42', { level: 1 }), saved(7, { level: 1 }), saved(8)];

  const answer = await ext.send({ type: 'GBF_IMPORT', data: { type: 'gbf_roster', weapons } }, VIEWER_SENDER);

  assert.deepEqual([answer.added, answer.existing], [1, 2]);
  assert.deepEqual(byId(ext), [['42', 'stash:1', 90], ['7', 'inventory', 90], ['8', 'inventory', 90]]);
});

test('a pick-up finds its gift whatever form the ID has, and leaves equal inventory IDs alone', async () => {
  const gift = { ...saved('crate:5', { place: 'crate:list', level: null }), image_id: '1', rarity: '4', number: 1 };
  const ext = createExtension({ weapons: [saved(5), gift, saved('5', { place: 'stash:1' })] });

  await createPage(ext).browse('/present/receive',
    { presents: { id: 5, item_kind_id: 1 }, already_received: [], expired_present: [] }, { method: 'POST' });

  assert.deepEqual(byId(ext), [['5', 'stash:1', 90]]);
});

test('a scan of text IDs matches a list that gives numbers', async () => {
  const ext = createExtension();
  const page = createPage(ext);
  await browseInventory(page, 'weapon', ['1', '2', '3']);
  ext.clock.now += MINUTE;
  await browseInventory(page, 'weapon', [1, 3]);
  assert.deepEqual(ext.data.weapons.map(i => i.instance_id), ['1', '3']);
});
