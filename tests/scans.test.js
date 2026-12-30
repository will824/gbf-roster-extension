'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage } = require('./harness');
const {
  FIRE, ids, listPage, inventoryPath, stashPath, browseInventory, range,
} = require('./game');

const stored = (ext, category = 'weapons') => (ext.data[category] || []).map(i => i.instance_id).sort();
const sorted = list => [...list].sort();
const MINUTE = 60 * 1000;

// An extension that already holds `all` as scanned weapons, and time has passed
async function scanned(all) {
  const ext = createExtension();
  const page = createPage(ext);
  await browseInventory(page, 'weapon', all);
  ext.clock.now += MINUTE;
  return { ext, page };
}

const ALL = ids('w', 1, 60);                        // three pages
const SOLD = 'w30';
const LEFT = ALL.filter(id => id !== SOLD);         // 59 items, three pages

test('a skipped page deletes nothing', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', LEFT, [1, 3]);

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});

test('the last page on its own deletes nothing', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', LEFT, [3]);

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});

test('the last page deletes nothing when no scan was ever started', async () => {
  const ext = createExtension({ weapons: ALL.map(instance_id => ({ instance_id, last_seen: 1 })) });
  const page = createPage(ext);

  await browseInventory(page, 'weapon', LEFT, [3]);

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});

test('jumping from page 1 to page 39 deletes nothing', async () => {
  const all = ids('w', 1, 771);
  const { ext, page } = await scanned(all);

  await browseInventory(page, 'weapon', all, [1, 39]);

  assert.strictEqual(stored(ext).length, 771);
});

test('a complete scan deletes only the missing item', async () => {
  const { ext, page } = await scanned(ALL);
  await browseInventory(page, 'npc', ids('c', 1, 3));

  await browseInventory(page, 'weapon', LEFT, [1, 2]);
  assert.strictEqual(stored(ext).length, 60, 'nothing is deleted before the last page');
  assert.strictEqual(ext.data.scans['weapons/inventory'].completed_at, 0);

  await browseInventory(page, 'weapon', LEFT, [3]);

  assert.deepStrictEqual(stored(ext), sorted(LEFT));
  assert.strictEqual(stored(ext, 'characters').length, 3);
  assert.strictEqual(ext.data.scans['weapons/inventory'].completed_at, ext.clock.now);
  assert.strictEqual(ext.data.last_full_sync_weapons, ext.clock.now);
});

test('pages after page 1 may come in any order', async () => {
  const all = ids('w', 1, 100);
  const left = all.filter(id => id !== 'w55');
  const { ext, page } = await scanned(all);

  await browseInventory(page, 'weapon', left, [1, 4, 2, 5, 2, 3]);

  assert.deepStrictEqual(stored(ext), sorted(left));
});

test('all pages seen but fewer IDs than the total deletes nothing', async () => {
  const { ext, page } = await scanned(ALL);

  for (const n of [1, 2, 3]) {
    await page.browse(inventoryPath('weapon', n), listPage('weapon', LEFT, n, { count: 60 }));
  }

  assert.deepStrictEqual(stored(ext), sorted(ALL));
  assert.strictEqual(ext.data.scans['weapons/inventory'].completed_at, 0);
});

test('enough IDs without every page deletes nothing', async () => {
  const { ext, page } = await scanned(ALL);

  // pages 1 and 3 alone hold 40 IDs, more than the total the game gives
  await browseInventory(page, 'weapon', ALL, [1, 3], { count: 30 });

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});

test('a response without a page count deletes nothing', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', ['w1'], [1], { last: undefined });
  await browseInventory(page, 'weapon', ['w1'], [1], { last: 0 });

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});

test('an item seen elsewhere during the scan is kept', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', LEFT, [1, 2]);
  ext.clock.now += MINUTE;
  await page.browse('/party/weapon/1', listPage('weapon', [SOLD], 1));
  await browseInventory(page, 'weapon', LEFT, [3]);

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});

const CHANGES = {
  'the total':          { count: 58 },
  'the page count':     { last: 4 },
  'the sort field':     { options: { sort: '2' } },
  'the sort direction': { options: { sort_type: '1' } },
};

for (const [what, change] of Object.entries(CHANGES)) {
  test(`${what} changing during a scan discards it`, async () => {
    const { ext, page } = await scanned(ALL);

    await browseInventory(page, 'weapon', LEFT, [1]);
    await browseInventory(page, 'weapon', LEFT, [2], change);
    assert.strictEqual(ext.data.scans['weapons/inventory'], undefined);
    await browseInventory(page, 'weapon', LEFT, [3]);
    await browseInventory(page, 'weapon', LEFT, [2]);

    assert.deepStrictEqual(stored(ext), sorted(ALL));

    // the next page 1 starts another
    await browseInventory(page, 'weapon', LEFT);
    assert.deepStrictEqual(stored(ext), sorted(LEFT));
  });
}

test('a scan older than 60 minutes is discarded', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', LEFT, [1, 2]);
  ext.clock.now += 61 * MINUTE;
  await browseInventory(page, 'weapon', LEFT, [3]);

  assert.deepStrictEqual(stored(ext), sorted(ALL));
  assert.strictEqual(ext.data.scans['weapons/inventory'], undefined);
});

test('a scan finished within 60 minutes still counts', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', LEFT, [1, 2]);
  ext.clock.now += 59 * MINUTE;
  await browseInventory(page, 'weapon', LEFT, [3]);

  assert.deepStrictEqual(stored(ext), sorted(LEFT));
});

test('a filtered page in between adds items and leaves the scan alone', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', LEFT, [1, 2]);
  await browseInventory(page, 'weapon', ['fire1'], [1], { filter: FIRE });
  await browseInventory(page, 'weapon', LEFT, [3]);

  assert.deepStrictEqual(stored(ext), sorted([...LEFT, 'fire1']));
});

test('filtered pages never make a scan', async () => {
  const { ext, page } = await scanned(ALL);

  await browseInventory(page, 'weapon', ids('f', 1, 3), undefined, { filter: FIRE });
  await browseInventory(page, 'weapon', ids('r', 1, 3), undefined, { options: { rarity: '4' } });

  assert.deepStrictEqual(stored(ext), sorted([...ALL, ...ids('f', 1, 3), ...ids('r', 1, 3)]));
});

test('an empty list never empties the inventory', async () => {
  const { ext, page } = await scanned(ALL);

  for (const last of [0, 1]) {
    await page.browse(inventoryPath('weapon', 1), listPage('weapon', [], 1, { last }));
  }

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});

test('storage saved by v1.1.0 loses nothing', async () => {
  const old = ALL.map(instance_id => ({ instance_id, master_id: '1040000000', last_seen: 1 }));
  const ext = createExtension({
    weapons: old,
    scan_start_weapons: 500,
    pagination_weapons: { current: 2, last: 3, total: 60, type: 'weapon', filtered: false },
    last_full_sync_weapons: 400,
  });
  const page = createPage(ext);

  await browseInventory(page, 'weapon', LEFT, [3]);
  await browseInventory(page, 'weapon', LEFT, [2]);
  await page.browse('/party/weapon/1', listPage('weapon', ['w1'], 1));

  assert.deepStrictEqual(stored(ext), sorted(ALL));

  // and once a scan is complete, items without a place count as inventory
  ext.clock.now += MINUTE;
  await browseInventory(page, 'weapon', LEFT);
  assert.deepStrictEqual(stored(ext), sorted(LEFT));
});

test('a stash scan with a skipped page deletes nothing', async () => {
  const ext = createExtension();
  const page = createPage(ext);
  for (const n of range(3)) await page.browse(stashPath('weapon', '1', n), listPage('weapon', ALL, n));
  ext.clock.now += MINUTE;

  for (const n of [1, 3]) await page.browse(stashPath('weapon', '1', n), listPage('weapon', LEFT, n));

  assert.deepStrictEqual(stored(ext), sorted(ALL));
});
