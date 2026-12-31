// Responses that must not be read as saying anything about a whole list.

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage, GAME_SENDER } = require('./harness');
const {
  NO_FILTER, ids, listPage, inventoryPath, stashPath, browseInventory, browseStash,
} = require('./game');

const MINUTE = 60 * 1000;
const stored = ext => ext.data.weapons.map(i => i.instance_id).sort();
const sorted = list => [...list].sort();

const INVENTORY = ids('w', 1, 40);     // two pages
const BOXED     = ids('box', 1, 10);
const ALL       = sorted([...INVENTORY, ...BOXED]);

// 40 scanned weapons and 10 in a stash
async function scanned() {
  const ext = createExtension();
  const page = createPage(ext);
  await browseInventory(page, 'weapon', INVENTORY);
  await browseStash(page, 'weapon', '1', BOXED);
  ext.clock.now += MINUTE;
  return { ext, page };
}

// ── Numbers ────────────────────────────────────────────────────────────────

// Number() reads each of these as 0, 1 or "use the page in the address"
const NOT_NUMBERS = [false, true, [], [0], [1], {}, ' ', 'abc', '1.0', '0x1'];

for (const value of NOT_NUMBERS) {
  test(`${JSON.stringify(value)} is not a number: nothing is deleted`, async () => {
    const { ext, page } = await scanned();
    const totals = structuredClone(ext.data.totals);

    // a one-item list on one page, with one of its numbers unreadable
    for (const field of ['current', 'last', 'count']) {
      await page.browse(inventoryPath('weapon', 1), listPage('weapon', ['w1'], 1, { [field]: value }));
    }
    // an empty stash, likewise
    for (const field of ['current', 'last', 'count']) {
      const empty = { current: 1, last: 0, count: 0, [field]: value };
      await page.browse(stashPath('weapon', '1', 1), listPage('weapon', [], 1, empty));
    }

    assert.deepStrictEqual(stored(ext), ALL);
    assert.deepStrictEqual(ext.data.totals, totals);
  });
}

test('strings of digits work as numbers', async () => {
  const { ext, page } = await scanned();
  const left = INVENTORY.slice(1);

  for (const n of [1, 2]) {
    await page.browse(inventoryPath('weapon', n),
      listPage('weapon', left, n, { current: String(n), last: '2', count: ' 39 ' }));
  }
  await page.browse(stashPath('weapon', '1', 1),
    listPage('weapon', [], 1, { current: '1', last: '0', count: '0' }));

  assert.deepStrictEqual(stored(ext), sorted(left));
});

test('a missing page number is the page asked for', async () => {
  const { ext, page } = await scanned();
  const left = INVENTORY.slice(1);

  await browseInventory(page, 'weapon', left, [1, 2], { current: undefined });
  await page.browse(stashPath('weapon', '1', 1), listPage('weapon', [], 1, { current: undefined }));

  assert.deepStrictEqual(stored(ext), sorted(left));
});

test('any other page number removes nothing, and the items of its page are saved', async () => {
  for (const current of [null, '', 0, '0', -1, 1.5, 3, '3', 1000]) {
    const { ext, page } = await scanned();
    const left = ['fresh', ...INVENTORY.slice(2)];

    await browseInventory(page, 'weapon', left, [1, 2], { current });
    await browseStash(page, 'weapon', '1', ['b'], [1], { current });
    await browseStash(page, 'weapon', '1', [], [1], { current });

    assert.deepStrictEqual(stored(ext), sorted([...ALL, 'fresh', 'b']), JSON.stringify(current));
  }
});

test('a rarity filter of an unknown kind is no proof of an unfiltered list', async () => {
  for (const rarity of [false, true, [], {}, ' ', '00', 'none', 4, '4']) {
    const { ext, page } = await scanned();
    await browseInventory(page, 'weapon', ['w1', 'fresh'], [1], { options: { rarity } });
    await browseStash(page, 'weapon', '1', [], [1], { options: { rarity } });
    assert.deepStrictEqual(stored(ext), sorted([...ALL, 'fresh']), JSON.stringify(rarity));
  }
  for (const rarity of [undefined, null, '', 0, '0']) {
    const { ext, page } = await scanned();
    await browseStash(page, 'weapon', '1', [], [1], { options: { rarity } });
    assert.deepStrictEqual(stored(ext), sorted(INVENTORY), JSON.stringify(rarity));
  }
});

// The background does not rely on the content script having checked
const UNREADABLE = [
  { current: '1' }, { current: 1.5 }, { current: null },
  { last: true }, { last: '1' }, { last: -1 }, { last: null },
  { count: '1' }, { count: -1 }, { count: null }, { count: undefined },
];

for (const change of UNREADABLE) {
  const name = Object.entries(change).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join();

  test(`the background keeps the items but not the page numbers: ${name}`, async () => {
    const ext = createExtension({
      weapons: [{ instance_id: 'mine', place: 'inventory' }, { instance_id: 'boxed', place: 'stash:1' }],
    });
    const capture = (place, items, pagination) => ext.send(
      { type: 'GBF_ITEMS', category: 'weapons', place, items, pagination, filtered: false, session: null },
      GAME_SENDER,
    );
    const page = { current: 1, last: 2, count: 2, sort: 's' };
    await capture('inventory', [{ instance_id: 'mine' }], page);
    ext.clock.now += MINUTE;
    const totals = structuredClone(ext.data.totals);

    const answer = await capture('inventory', [{ instance_id: 'new', master_id: '1' }],
      { ...page, last: 1, count: 1, ...change });
    await capture('stash:1', [], { current: 1, last: 0, count: 0, sort: 's', ...change });

    assert.strictEqual(answer.ok, true);
    assert.deepStrictEqual(stored(ext), ['boxed', 'mine', 'new']);
    assert.deepStrictEqual(ext.data.totals, totals);
    assert.strictEqual(ext.data.scans['weapons/inventory'], undefined, 'the scan is over');
  });
}

// ── Filters ────────────────────────────────────────────────────────────────

const SORT = { sort: '1', sort_type: '0' };
const NO_FILTER_OBJECT = {
  '{}':                 {},
  '[]':                 [],
  'no filter':          SORT,
  'an empty filter':    { ...SORT, filter: {} },
  'filter []':          { ...SORT, filter: [] },
  'filter ["0"]':       { ...SORT, filter: ['0'] },
  'filter ""':          { ...SORT, filter: '' },
  'filter "000000"':    { ...SORT, filter: '000000' },
  'filter 0':           { ...SORT, filter: 0 },
  'filter null':        { ...SORT, filter: null },
};

for (const [name, options] of Object.entries(NO_FILTER_OBJECT)) {
  test(`options with ${name} count as filtered`, async () => {
    const { ext, page } = await scanned();
    const response = (all, n) => ({ ...listPage('weapon', all, n), options });
    const totals = structuredClone(ext.data.totals);

    // does not start a scan, complete a one-page one or store a total
    await page.browse(inventoryPath('weapon', 1), response(['w1'], 1));
    assert.ok(ext.data.scans['weapons/inventory'].completed_at < ext.clock.now);
    // does not empty a stash
    await page.browse(stashPath('weapon', '1', 1), response([], 1));
    // does not advance or complete a scan
    await browseInventory(page, 'weapon', INVENTORY.slice(1), [1]);
    await page.browse(inventoryPath('weapon', 2), response(INVENTORY.slice(1), 2));

    assert.deepStrictEqual(stored(ext), ALL);
    assert.deepStrictEqual(ext.data.scans['weapons/inventory'].pages, [1]);
    assert.strictEqual(ext.data.totals.weapons['stash:1'], totals.weapons['stash:1']);
    assert.strictEqual(ext.data.totals.weapons.inventory, 39, 'from the unfiltered page only');
  });
}

test('the recorded filter object is not a filter', async () => {
  const { ext, page } = await scanned();

  await page.browse(inventoryPath('weapon', 1),
    { ...listPage('weapon', ['w1'], 1), options: { ...SORT, filter: NO_FILTER } });

  assert.deepStrictEqual(stored(ext), sorted(['w1', ...BOXED]));
});

// ── Origins ────────────────────────────────────────────────────────────────

test('list paths on other origins send nothing', async () => {
  const page = createPage(createExtension());
  const response = listPage('weapon', ['planted'], 1);

  for (const route of [
    'https://example.com/weapon/list/1',
    '//example.com/weapon/list/1',
    'http://game.granbluefantasy.jp/weapon/list/1',
    'https://game.granbluefantasy.jp.example.com/weapon/list/1',
    'https://example.com/party/weapon/1',
  ]) {
    await page.browse(route, response);
    await page.browseXHR(route, response);
  }

  assert.deepStrictEqual(page.sent, []);
});
