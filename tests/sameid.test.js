// A number and its text are the same ID

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, VIEWER_SENDER } = require('./harness');
const { openViewer } = require('./dom');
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

// ── Copies with different masters ──────────────────────────────────────────

const BOW = saved(42, { place: 'stash:7', master_id: '1041234567', level: 140, skill_level: '18' });
const AXE = saved('42', { master_id: '1047654321', image_id: '1047654321', level: 77, last_seen: 5 });
const pair = (...more) => createExtension({ weapons: [structuredClone(BOW), structuredClone(AXE), ...more] });
const copies = ext => ext.data.weapons.filter(i => String(i.instance_id) === '42');
const row42 = (id, param) => ({ param: { id: 42, ...param }, master: id ? { id } : {} });

test('copies with different masters are kept as they are', async () => {
  const ext = pair(saved('b'));
  const page = createPage(ext);

  await page.browse('/party/weapon/1', { list: [entry('weapon', '200')] });
  assert.deepEqual(copies(ext), [BOW, AXE]);
  // a row that does not say which one it is changes neither
  await page.browse('/party/weapon/1', { list: [row42(null, { level: 1 })] });
  assert.deepEqual(copies(ext), [BOW, AXE]);
  // an import knows the ID already
  const answer = await ext.send({ type: 'GBF_IMPORT', data: { weapons: [saved('42', { level: 1 })] } }, VIEWER_SENDER);
  assert.deepEqual([answer.added, answer.existing], [0, 1]);
  assert.deepEqual(copies(ext), [BOW, AXE]);

  // a row with the master of one of them updates that one only
  for (const [master, level] of [['1041234567', 141], ['1047654321', 78]]) {
    await page.browse('/party/weapon/1', { list: [row42(master, { level })] });
  }
  assert.deepEqual(copies(ext).map(i => [i.master_id, i.level, i.place, i.skill_level]),
    [['1041234567', 141, 'stash:7', '18'], ['1047654321', 78, 'inventory', undefined]]);
});

test('a missing master ID, or zeros before it, make no difference between copies', async () => {
  for (const master_id of [undefined, null, '', '0', '01040000000', 1040000000]) {
    const ext = createExtension({ weapons: [saved(42, { place: 'stash:7' }), saved('42', { master_id })] });
    await createPage(ext).browse('/party/weapon/1', { list: [entry('weapon', 'other')] });
    assert.deepEqual(byId(ext).slice(0, 1), [['42', 'stash:7', 90]]);
    assert.equal(ext.data.weapons.length, 2);
  }
});

test('no scan and no empty list removes a copy with another master, everything else as usual', async () => {
  for (const place of ['inventory', 'stash:7']) {
    for (const seen of [[], ['42']]) {
      const ext = pair(saved('keep', { place }), saved('gone', { place }), saved('gone too', { place }));
      const page = createPage(ext);
      ext.clock.now += MINUTE;
      const path = place === 'inventory' ? inventoryPath('weapon', 1) : stashPath('weapon', '7', 1);
      const list = ['keep', ...seen];
      const response = listPage('weapon', list, 1);
      if (seen.length) response.list[1] = row42('1041234567');

      await page.browse(path, response);
      assert.equal(copies(ext).length, 2);
      assert.deepEqual(ext.data.weapons.map(i => i.instance_id).filter(id => String(id) !== '42'), ['keep']);

      if (place === 'inventory') continue;
      await page.browse(path, listPage('weapon', [], 1));
      assert.deepEqual(ext.data.weapons.map(i => String(i.instance_id)), ['42', '42']);
    }
  }
});

test('the viewer shows and exports both copies', async () => {
  const ui = await openViewer({ weapons: [BOW, AXE] });
  ui.click('[data-tab="weapons"]');
  assert.equal(ui.cards().length, 2);
  const shown = () => ui.get('detail-body').textContent;
  for (const [n, { master_id }] of [[0, BOW], [1, AXE]]) {
    ui.cards()[n].click();
    assert.ok(shown().includes(master_id));
    ui.change({ weapons: [structuredClone(BOW), structuredClone(AXE)] });
    assert.ok(shown().includes(master_id), 'a redraw switched to the other one');
  }
  ui.click('#export-btn');
  await ui.settle();
  assert.deepEqual(ui.downloads[0].weapons.map(i => [i.instance_id, i.level]), [[42, 140], ['42', 77]]);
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
