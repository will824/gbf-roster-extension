'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage, VIEWER_SENDER } = require('./harness');
const {
  ids, listPage, inventoryPath, browseInventory, browseStash,
} = require('./game');

const stored = (ext, category) => (ext.data[category] || []).map(i => i.instance_id).sort();
const sorted = list => [...list].sort();

function setup(initial) {
  const ext = createExtension(initial);
  return { ext, page: createPage(ext) };
}

test('three pages arriving at once keep 60 of 60 items', async () => {
  const { ext, page } = setup();
  const all = ids('w', 1, 60);

  await Promise.all([1, 2, 3].map(n => page.browse(inventoryPath('weapon', n), listPage('weapon', all, n))));

  assert.deepStrictEqual(stored(ext, 'weapons'), sorted(all));
});

test('pages captured through XHR are stored too', async () => {
  const { ext, page } = setup();
  const all = ids('c', 1, 5);

  await page.browseXHR(inventoryPath('npc', 1), listPage('npc', all, 1));

  assert.deepStrictEqual(stored(ext, 'characters'), sorted(all));
});

test('a failed save is reported, and the next one works', async () => {
  const { ext, page } = setup();
  const all = ids('w', 1, 40);

  ext.storage.failNextSet = 'QUOTA_BYTES quota exceeded';
  const [failed] = await page.browse(inventoryPath('weapon', 1), listPage('weapon', all, 1));

  assert.strictEqual(failed.ok, false);
  assert.strictEqual(ext.data.last_error.message, 'QUOTA_BYTES quota exceeded');

  const [next] = await page.browse(inventoryPath('weapon', 2), listPage('weapon', all, 2));

  assert.strictEqual(next.ok, true);
  assert.strictEqual(ext.data.last_error, null);
  assert.deepStrictEqual(stored(ext, 'weapons'), sorted(ids('w', 21, 40)));
});

test('a failed save does not block the pages queued behind it', async () => {
  const { ext, page } = setup();
  const all = ids('w', 1, 60);

  ext.storage.failNextSet = 'disk full';
  await Promise.all([1, 2, 3].map(n => page.browse(inventoryPath('weapon', n), listPage('weapon', all, n))));

  assert.deepStrictEqual(stored(ext, 'weapons'), sorted(ids('w', 21, 60)));
});

test('an import and captures at the same time keep everything', async () => {
  const { ext, page } = setup();
  const all = ids('w', 1, 60);                     // only 2 of 3 pages: no complete scan
  const data = { weapons: [{ instance_id: 'imported', master_id: '1' }] };

  await Promise.all([
    page.browse(inventoryPath('weapon', 1), listPage('weapon', all, 1)),
    ext.send({ type: 'GBF_IMPORT', data }, VIEWER_SENDER),
    page.browse(inventoryPath('weapon', 2), listPage('weapon', all, 2)),
  ]);

  assert.deepStrictEqual(stored(ext, 'weapons'), sorted([...ids('w', 1, 40), 'imported']));
});

test('totals are stored per place from unfiltered pages', async () => {
  const { ext, page } = setup();

  await browseInventory(page, 'weapon', ids('w', 1, 50), [2]);
  await browseStash(page, 'weapon', '3', ids('s', 1, 7));

  assert.deepStrictEqual(ext.data.totals.weapons, { inventory: 50, 'stash:3': 7 });
});

test('clear empties the roster, scans and totals', async () => {
  const { ext, page } = setup();
  await browseInventory(page, 'weapon', ids('w', 1, 30), [1]);

  await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER);

  assert.deepStrictEqual(ext.data.weapons, []);
  assert.deepStrictEqual(ext.data.scans, {});
  assert.deepStrictEqual(ext.data.totals, {});
});

test('paused sync captures nothing', async () => {
  const { ext, page } = setup();
  page.window.postMessage({ __gbfRosterSync: true, syncEnabled: false });

  await browseInventory(page, 'weapon', ids('w', 1, 20));

  assert.strictEqual(ext.data.weapons, undefined);
});
