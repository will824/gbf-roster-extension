'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage } = require('./harness');
const {
  FIRE, ids, listPage, inventoryPath, stashPath, browseInventory, browseStash,
} = require('./game');

const MINUTE = 60 * 1000;
const stored = (ext, category = 'weapons') => (ext.data[category] || []).map(i => i.instance_id).sort();
const sorted = list => [...list].sort();
const inPlace = (ext, place, category = 'weapons') =>
  ext.data[category].filter(i => i.place === place).map(i => i.instance_id).sort();

function setup() {
  const ext = createExtension();
  return { ext, page: createPage(ext) };
}

test('a 6-item summon stash leaves 225 saved summons alone', async () => {
  const { ext, page } = setup();
  const inventory = ids('s', 1, 225);
  await browseInventory(page, 'summon', inventory);
  ext.clock.now += MINUTE;

  await browseStash(page, 'summon', '1', ids('box', 1, 6));

  assert.strictEqual(stored(ext, 'summons').length, 225 + 6);
  assert.deepStrictEqual(inPlace(ext, 'inventory', 'summons'), sorted(inventory));
  assert.deepStrictEqual(inPlace(ext, 'stash:1', 'summons'), sorted(ids('box', 1, 6)));
});

test('paging through a 238-item weapon stash leaves 771 weapons alone', async () => {
  const { ext, page } = setup();
  const inventory = ids('w', 1, 771);
  await browseInventory(page, 'weapon', inventory);
  ext.clock.now += MINUTE;

  await browseStash(page, 'weapon', '1', ids('box', 1, 238));

  assert.strictEqual(stored(ext).length, 771 + 238);
  assert.deepStrictEqual(inPlace(ext, 'inventory'), sorted(inventory));
  assert.strictEqual(inPlace(ext, 'stash:1').length, 238);
});

test('two stashes do not affect each other', async () => {
  const { ext, page } = setup();
  await browseStash(page, 'weapon', '1', ids('a', 1, 30));
  await browseStash(page, 'weapon', '2', ids('b', 1, 30));
  ext.clock.now += MINUTE;

  // interleaved, with one item gone from each
  const a = ids('a', 2, 30);
  const b = ids('b', 2, 30);
  await browseStash(page, 'weapon', '1', a, [1]);
  await browseStash(page, 'weapon', '2', b, [1]);
  await browseStash(page, 'weapon', '1', a, [2]);

  assert.deepStrictEqual(inPlace(ext, 'stash:1'), sorted(a));
  assert.strictEqual(inPlace(ext, 'stash:2').length, 30);

  await browseStash(page, 'weapon', '2', b, [2]);
  assert.deepStrictEqual(inPlace(ext, 'stash:2'), sorted(b));
});

test('an emptied stash is cleaned up, and only that stash', async () => {
  const { ext, page } = setup();
  await browseInventory(page, 'summon', ids('s', 1, 5));
  await browseStash(page, 'summon', '1', ids('a', 1, 5));
  await browseStash(page, 'summon', '2', ids('b', 1, 5));
  ext.clock.now += MINUTE;

  await page.browse(stashPath('summon', '1', 1), listPage('summon', [], 1));

  assert.deepStrictEqual(stored(ext, 'summons'), sorted([...ids('s', 1, 5), ...ids('b', 1, 5)]));
  assert.strictEqual(ext.data.totals.summons['stash:1'], 0);
});

test('other empty lists empty no stash', async () => {
  const { ext, page } = setup();
  await browseStash(page, 'weapon', '1', ids('a', 1, 25));
  const before = stored(ext);
  const browse = (n, options) => page.browse(stashPath('weapon', '1', n), listPage('weapon', [], n, options));

  await browse(1, { filter: FIRE });              // nothing matches the filter
  await browse(3);                                // count 0, but not page 1
  await browse(1, { count: 25 });                 // the stash is not empty
  await browse(1, { count: undefined });          // the game does not say
  await browse(1, { count: '' });
  // count 0, but the list is not empty
  await page.browse(stashPath('weapon', '1', 1), listPage('weapon', ids('a', 1, 3), 1, { count: 0 }));
  // no options, so no telling if it is filtered; then no list at all
  await page.browse(stashPath('weapon', '1', 1), { list: [], current: 1, last: 0, count: 0 });
  await page.browse(stashPath('weapon', '1', 1), { current: 1, last: 0, count: 0 });

  assert.deepStrictEqual(stored(ext), before);
});

for (const [name, from, to] of [
  ['inventory to stash', 'inventory', 'stash:1'],
  ['stash to inventory', 'stash:1', 'inventory'],
]) {
  const browse = (page, place, all) => (place === 'inventory'
    ? browseInventory(page, 'weapon', all)
    : browseStash(page, 'weapon', '1', all));

  test(`${name}: an item keeping its ID moves, without a duplicate`, async () => {
    const { ext, page } = setup();
    await browse(page, from, ['moved', 'stays']);
    await browse(page, to, ['other']);
    ext.clock.now += MINUTE;

    await browse(page, to, ['other', 'moved']);
    assert.deepStrictEqual(inPlace(ext, to), ['moved', 'other']);
    await browse(page, from, ['stays']);

    assert.deepStrictEqual(stored(ext), ['moved', 'other', 'stays']);
    assert.deepStrictEqual(inPlace(ext, from), ['stays']);
    assert.deepStrictEqual(inPlace(ext, to), ['moved', 'other']);
  });

  test(`${name}: an item getting a new ID is replaced after both are scanned`, async () => {
    const { ext, page } = setup();
    await browse(page, from, ['old', 'stays']);
    ext.clock.now += MINUTE;

    await browse(page, to, ['new']);
    assert.deepStrictEqual(stored(ext), ['new', 'old', 'stays'], 'stale until its place is scanned');
    await browse(page, from, ['stays']);

    assert.deepStrictEqual(inPlace(ext, from), ['stays']);
    assert.deepStrictEqual(inPlace(ext, to), ['new']);
  });
}

const OWNED = {
  '/party/npcs/1/1':                    ['npc', 'characters'],
  '/party/weapon/1':                    ['weapon', 'weapons'],
  '/party/summon/1/2':                  ['summon', 'summons'],
  '/weapon/enhancement_materials/1/9':  ['weapon', 'weapons'],
};

for (const [route, [kind, category]] of Object.entries(OWNED)) {
  test(`${route} adds and updates, and never deletes or moves`, async () => {
    const { ext, page } = setup();
    await browseInventory(page, kind, ['kept', 'unlisted']);
    if (kind !== 'npc') await browseStash(page, kind, '1', ['boxed']);
    ext.clock.now += MINUTE;
    const places = () => Object.fromEntries(ext.data[category].map(i => [i.instance_id, i.place]));
    const before = places();
    const listed = kind === 'npc' ? ['kept', 'fresh'] : ['kept', 'boxed', 'fresh'];

    // even as page 1 of a one-page list, and even as an empty one
    await page.browse(route, listPage(kind, listed, 1));
    await page.browse(route, listPage(kind, [], 1));

    assert.deepStrictEqual(places(), { ...before, fresh: 'inventory' });
    assert.strictEqual(ext.data[category].find(i => i.instance_id === 'kept').last_seen, ext.clock.now);
    assert.strictEqual(ext.data.scans[`${category}/inventory`].start, ext.clock.now - MINUTE);
  });
}

test('other paths send nothing', async () => {
  const { page } = setup();
  const response = listPage('summon', ['support'], 1);

  for (const route of [
    '/quest/content/supporter/1',
    '/party/candidate_npc/1',
    '/rest/raid/summon_list',
    '/weapon/container_list/1',
    '/npc/container_list/1/1',
    '/shop/weapon/list/1',
    '/weapon/list_of_something/1',
    '/party/summoner/1',
    '/unknown',
  ]) {
    await page.browse(route, response);
    await page.browseXHR(route, response);
  }

  assert.deepStrictEqual(page.sent, []);
});

test('each list is stored by its path, whatever its tpl_type says', async () => {
  const { ext, page } = setup();

  await page.browse(inventoryPath('weapon', 1), listPage('weapon', ['w'], 1, { options: { tpl_type: 'npc' } }));

  assert.deepStrictEqual(stored(ext), ['w']);
});
