// What proves that an item is gone: complete scans and consistent answers

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage } = require('./harness');
const { NO_FILTER, ids, listPage, entry, inventoryPath, stashPath } = require('./game');

const MINUTE = 60 * 1000;
const stored = (ext, category = 'weapons') => (ext.data[category] || []).map(i => i.instance_id).sort();
const sorted = list => [...list].map(String).sort();

const gift = id => ({
  id: String(id), item_kind_id: '1', item_id: '1040000000', item_image_id: '1040000000',
  rarity: '4', number: '1', received_at: '0',
});

// The three places with a scan of their own: how to open a page of a list there
const PLACES = {
  inventory: {
    key: 'weapons/inventory', size: 20, make: (from, to) => ids('w', from, to), id: id => id,
    open: (page, all, n, change) => page.browse(inventoryPath('weapon', n), listPage('weapon', all, n, change)),
  },
  stash: {
    key: 'weapons/stash:7', size: 20, make: (from, to) => ids('b', from, to), id: id => id,
    open: (page, all, n, change) => page.browse(stashPath('weapon', '7', n), listPage('weapon', all, n, change)),
  },
  crate: {
    key: 'weapons/crate:list', size: 10,
    make: (from, to) => Array.from({ length: to - from + 1 }, (_, i) => 100 + from + i), id: id => `crate:${id}`,
    open: (page, all, n, change) => page.browse(`/present/list/1/0/${n}/0`, {
      list: all.slice((n - 1) * 10, n * 10).map(gift), count: all.length, last: Math.ceil(all.length / 10), ...change,
    }),
  },
};

const pagesOf = (place, all) => Array.from({ length: Math.ceil(all.length / place.size) }, (_, i) => i + 1);

async function scan(place, page, all, order = pagesOf(place, all)) {
  for (const n of order) await place.open(page, all, n);
}

// A place holding `pages` full pages less three, scanned a minute ago
async function scanned(place, pages = 4) {
  const all = place.make(1, pages * place.size - 3);
  const ext = createExtension();
  const page = createPage(ext);
  await scan(place, page, all);
  ext.clock.now += MINUTE;
  return { ext, page, all, has: id => stored(ext).includes(place.id(id)), scan: () => ext.data.scans[place.key] };
}

const without = (all, ...gone) => all.filter(id => !gone.includes(id));

for (const [name, place] of Object.entries(PLACES)) {
  // ── Normal use ───────────────────────────────────────────────────────────

  for (const [what, order] of Object.entries({
    'in order':                         [1, 2, 3, 4],
    'in mixed order':                   [1, 4, 2, 3],
    'with pages loaded twice':          [1, 1, 2, 2, 3, 4],
    'with scrolling back':              [1, 2, 3, 2, 4],
    'with scrolling back to the start': [1, 2, 1, 3, 2, 1, 4],
  })) {
    test(`${name}: a scan ${what} removes exactly what is gone`, async () => {
      const { ext, page, all, scan: current } = await scanned(place);
      const left = without(all, all[5], all[34]);

      await scan(place, page, left, order.slice(0, -1));
      assert.equal(stored(ext).length, all.length, 'removed before the last page');
      assert.equal(current().completed_at, 0);
      await scan(place, page, left, order.slice(-1));

      assert.deepEqual(stored(ext), sorted(left.map(place.id)));
      assert.equal(current().completed_at, ext.clock.now);
    });
  }

  test(`${name}: scan after scan, items sold and gained in between`, async () => {
    const { ext, page, all } = await scanned(place);
    const [fresh, other] = place.make(900, 901);
    for (const left of [
      without(all, all[0]),
      [...without(all, all[0], all[30]), fresh],            // the same number of items
      [other, ...without(all, all[0], all[30], all[31])],   // everything moves by one
      without(all, ...all.slice(0, place.size)),            // a page less
      all.slice(0, 1),
    ]) {
      ext.clock.now += MINUTE;
      await scan(place, page, left);
      assert.deepEqual(stored(ext), sorted(left.map(place.id)));
    }
  });

  test(`${name}: a scan goes on after the service worker stopped, and in two tabs`, async () => {
    const { ext, page, all } = await scanned(place);
    const left = without(all, all[7]);
    await scan(place, page, left, [1, 2]);

    const woken = createExtension({}, { storage: ext.storage, session: ext.session });
    woken.clock.now = ext.clock.now;
    await scan(place, createPage(woken), left, [3]);
    await scan(place, createPage(woken), left, [4]);

    assert.deepEqual(stored(woken), sorted(left.map(place.id)));
  });

  // ── The list changes during a scan ───────────────────────────────────────

  test(`${name}: overlapping copies of a page do not add up to a full scan`, async () => {
    const { ext, page, all, has, scan: current } = await scanned(place, 3);
    const size = place.size;
    const [x, y, z] = place.make(900, 902);
    const owned = all[size + 5];
    // Page 2 twice, each time without `owned` and with another item in its place;
    // page 3 repeats an ID of page 2. Counts and pages always fit.
    const list = (second, third) => [...all.slice(0, size), ...second, ...third];
    const rest = without(all.slice(size, 2 * size), owned);
    const third = all.slice(2 * size);

    await place.open(page, list([...rest, x], third), 1);
    await place.open(page, list([...rest, x], third), 2);
    await place.open(page, list([...rest, y], third), 2);
    await place.open(page, list([...rest, y], [y, ...third.slice(1)]), 3);
    await place.open(page, list([...rest, z], third), 3);

    assert.ok(has(owned));
    assert.ok(!current()?.completed_at);

    // the next full scan is as good as any
    ext.clock.now += MINUTE;
    await scan(place, page, without(all, all[3]));
    assert.deepEqual(stored(ext), sorted(without(all, all[3]).map(place.id)));
  });

  test(`${name}: an ID on two pages ends the scan`, async () => {
    const { ext, page, all, has, scan: current } = await scanned(place, 3);
    const size = place.size;
    // one item left page 1 and another came in at the end: page 2 starts one later
    const [fresh] = place.make(900, 900);
    const moved = [...without(all, all[2]), fresh];

    await place.open(page, all, 1);
    await place.open(page, all, 2);
    await place.open(page, [...all.slice(0, 2 * size), all[size], ...all.slice(2 * size + 1)], 3);
    assert.equal(current(), undefined);
    assert.ok(has(all[2 * size]));

    // on page 1 it starts another one at once
    await place.open(page, all, 1);
    await place.open(page, all, 2);
    ext.clock.now += MINUTE;
    await place.open(page, moved, 1);
    assert.deepEqual(current().pages, [1]);
    await place.open(page, moved, 2);
    await place.open(page, moved, 3);
    assert.ok(current().completed_at);
    assert.ok(!has(all[2]));
    assert.ok(has(all[size]));
  });

  test(`${name}: a page seen again with other IDs ends the scan`, async () => {
    const { page, all, has, scan: current } = await scanned(place, 3);
    const [fresh] = place.make(900, 900);
    const changed = [...without(all, all[place.size + 1]), fresh];

    await place.open(page, all, 1);
    await place.open(page, all, 2);
    await place.open(page, changed, 2);
    assert.equal(current(), undefined);
    await place.open(page, changed, 3);

    all.forEach(id => assert.ok(has(id)));
  });

  test(`${name}: each page counts for 60 minutes`, async () => {
    const { ext, page, all, has, scan: current } = await scanned(place, 3);
    const left = without(all, all[1]);

    await scan(place, page, left, [1, 2]);
    ext.clock.now += 59 * MINUTE;
    await scan(place, page, left, [1]);
    ext.clock.now += 2 * MINUTE;
    await scan(place, page, left, [3]);        // page 2 is too old by now
    assert.ok(has(all[1]));
    assert.deepEqual(sorted(current().pages), ['1', '3']);

    await scan(place, page, left, [2]);
    assert.ok(!has(all[1]));
    assert.ok(current().completed_at);
  });

  // ── Records of 1.2.0 ─────────────────────────────────────────────────────

  test(`${name}: an unfinished scan saved by 1.2.0 proves nothing`, async () => {
    for (const order of [[3], [2, 3], [3, 2], [2, 3, 1]]) {
      const { ext, page, all, scan: current } = await scanned(place, 3);
      const left = without(all, all[1]);
      ext.data.scans[place.key] = {
        start: ext.clock.now, last: 3, count: left.length, sort: name === 'crate' ? 'crate' : '["1","0"]',
        pages: [1, 2], ids: left.slice(0, 2 * place.size).map(place.id), completed_at: 0,
      };

      for (const n of order) {
        for (const answer of await place.open(page, left, n)) assert.equal(answer.ok, true);
      }

      assert.equal(stored(ext).length, all.length);
      assert.ok(!current()?.completed_at);
      await scan(place, page, left);
      assert.deepEqual(stored(ext), sorted(left.map(place.id)));
    }
  });

  test(`${name}: a finished scan saved by 1.2.0 stays finished, and the next one works`, async () => {
    const { ext, page, all, scan: current } = await scanned(place, 3);
    const { seen, ...old } = current();
    ext.data.scans[place.key] = { ...old, ids: [], completed_at: old.start };

    await scan(place, page, all, [2]);
    assert.ok(current().completed_at);

    await scan(place, page, without(all, all[1]));
    assert.deepEqual(stored(ext), sorted(without(all, all[1]).map(place.id)));
  });

  // ── Contradictory answers ────────────────────────────────────────────────

  test(`${name}: numbers that do not fit each other or the rows remove nothing`, async () => {
    const { ext, page, all, scan: current } = await scanned(place, 2);
    const one = [all[0]];
    const [fresh] = place.make(900, 900);
    const total = () => ext.data.totals.weapons[place.key.split('/')[1]];

    for (const change of [
      { last: 0 }, { last: 2 }, { last: 3 }, { count: 0 }, { count: 0, last: 0 }, { count: 0, last: 3 },
      { count: 2 }, { count: place.size + 1 }, { count: 1000 },
    ]) {
      await scan(place, page, all, [1]);
      await place.open(page, one, 1, change);
      assert.equal(stored(ext).length, all.length, JSON.stringify(change));
      assert.ok(!current()?.completed_at, JSON.stringify(change));
      // a page with a row too few is short, its total may still be right
      if (change.count !== 2) assert.equal(total(), all.length, `${JSON.stringify(change)} gave a total`);
    }
    // more rows than a page has
    const crowd = place.make(1, place.size + 1);
    const { list } = listPage('weapon', crowd, 1);
    await place.open(page, crowd, 1, { list: name === 'crate' ? crowd.map(gift) : [...list, entry('weapon', crowd.at(-1))], last: 1, count: place.size });
    assert.equal(stored(ext).length, all.length);
    assert.equal(total(), all.length);

    // its items count all the same
    await place.open(page, [fresh], 1, { last: 5 });
    assert.ok(stored(ext).includes(place.id(fresh)));
    assert.equal(total(), all.length);
  });
}

for (const name of ['inventory', 'stash']) {
  const place = PLACES[name];
  const path = n => (name === 'stash' ? stashPath('weapon', '7', n) : inventoryPath('weapon', n));

  test(`${name}: an answer for another page than the one asked for removes nothing`, async () => {
    const { ext, page, all, scan: current } = await scanned(place, 2);

    await page.browse(path(2), listPage('weapon', [all[0]], 1));
    await page.browse(path(3), listPage('weapon', [all[0], 'extra'], 1));
    await page.browse(path(2), listPage('weapon', [], 1));
    assert.deepEqual(stored(ext), sorted([...all, 'extra']));
    assert.ok(!current()?.completed_at);

    // nor does it stand for the page it names
    await scan(place, page, [...all], [1]);
    await page.browse(path(1), listPage('weapon', all, 2));
    assert.ok(!current()?.completed_at);
  });

  test(`${name}: a filter value of an unknown kind is no proof of an unfiltered list`, async () => {
    const { ext, page, all } = await scanned(place, 1);
    for (const value of ['', ' ', null, false, true, {}, [0], ['0'], [''], '0x0', '0 0', '-0', 0.5, 1, '1', '00100', 'none']) {
      const filter = { ...NO_FILTER, 6: value };
      await place.open(page, [all[0]], 1, { filter });
      await place.open(page, [], 1, { filter });
      assert.equal(stored(ext).length, all.length, JSON.stringify(value));
    }
    await place.open(page, [all[0]], 1, { filter: { 5: '0', 6: '000000', 9: 0, 24: [] } });
    assert.deepEqual(stored(ext), [all[0]]);
  });
}

test('a stash is emptied by a consistent empty answer only', async () => {
  const place = PLACES.stash;
  const empty = [
    { last: 0 }, { last: 1 }, { last: '0', count: '0' }, { last: '1', count: '0', current: '1' }, { current: undefined }, { current: 0 },
  ];
  for (const change of empty) {
    const { ext, page } = await scanned(place, 1);
    await place.open(page, [], 1, change);
    assert.deepEqual(stored(ext), [], JSON.stringify(change));
    assert.equal(ext.data.totals.weapons['stash:7'], 0);
  }

  const { ext, page, all } = await scanned(place, 1);
  for (const change of [
    { last: 2 }, { last: 3 }, { last: null }, { last: undefined }, { last: false }, { current: 2 }, { current: 3 },
    { count: 1 }, { count: null }, { list: [null] }, { list: [{}] },
  ]) {
    await place.open(page, [], 1, change);
    assert.equal(stored(ext).length, all.length, JSON.stringify(change));
  }
});

test('a pick-up ends the unfinished scans of the lists it changes', async () => {
  const pickUp = (page, id) => page.browse('/present/receive',
    { presents: gift(id), already_received: [], expired_present: [] }, { method: 'POST' });

  // The picked-up gift leaves room for one from page 2, and a new one arrives:
  // the number of gifts stays the same.
  const crate = await scanned(PLACES.crate, 2);
  const [fresh] = PLACES.crate.make(900, 900);
  const after = [...without(crate.all, crate.all[0]), fresh];
  await PLACES.crate.open(crate.page, crate.all, 1);
  await pickUp(crate.page, crate.all[0]);
  await PLACES.crate.open(crate.page, after, 2);
  assert.ok(crate.has(crate.all[10]), 'a gift that moved to page 1 was removed');
  await scan(PLACES.crate, crate.page, after);
  assert.deepEqual(stored(crate.ext), sorted(after.map(PLACES.crate.id)));

  // Likewise the inventory: one sold, one picked up
  const bag = await scanned(PLACES.inventory, 2);
  await PLACES.inventory.open(bag.page, bag.all, 1);
  await pickUp(bag.page, 555);
  assert.equal(bag.scan(), undefined);
  await scan(PLACES.inventory, bag.page, bag.all);
  assert.ok(bag.scan().completed_at);
  await pickUp(bag.page, 556);
  assert.ok(bag.scan().completed_at, 'a finished scan stays as it is');
});
