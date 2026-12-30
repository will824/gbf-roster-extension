'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage, GAME_SENDER, VIEWER_SENDER, EXT_ID } = require('./harness');
const { ids, browseInventory } = require('./game');

const stored = ext => (ext.data.weapons || []).map(i => i.instance_id).sort();

const capture = id => ({
  type: 'GBF_ITEMS', category: 'weapons', place: 'inventory',
  items: [{ instance_id: id }],
  pagination: { current: 1, last: 1, count: 1, sort: 'a' }, filtered: false,
});

const withWeapons = () => createExtension({ weapons: [{ instance_id: 'mine' }] });

test('the bridge relays captures only', async () => {
  const ext = withWeapons();
  const page = createPage(ext);

  for (const type of ['GBF_CLEAR', 'GBF_IMPORT', 'FETCH_DB']) {
    page.window.postMessage({ __gbfRoster: true, type, url: 'https://gbf.wiki/' });
  }

  assert.deepStrictEqual(page.sent, []);
  assert.deepStrictEqual(stored(ext), ['mine']);
});

const STRANGERS = {
  'a web page':             { id: EXT_ID, tab: { id: 3 }, url: 'https://example.com/' },
  'a look-alike game host': { id: EXT_ID, tab: { id: 3 }, url: 'https://game.granbluefantasy.jp.example.com/' },
  'another extension':      { id: 'other', tab: { id: 3 }, url: GAME_SENDER.url },
  'the viewer':             VIEWER_SENDER,
  'no tab':                 { id: EXT_ID, url: GAME_SENDER.url },
};

for (const [name, sender] of Object.entries(STRANGERS)) {
  test(`captures from ${name} are refused`, async () => {
    const ext = withWeapons();

    const answer = await ext.send(capture('planted'), sender);

    assert.strictEqual(answer.ok, false);
    assert.deepStrictEqual(stored(ext), ['mine']);
  });
}

test('captures of unknown categories or places are refused', async () => {
  const ext = withWeapons();
  const bad = [
    { category: 'sync_enabled' },
    { category: '__proto__' },
    { items: 'all of them' },
    { place: 'somewhere' },
    { place: ['stash:1'] },
  ];

  for (const change of bad) {
    const answer = await ext.send({ ...capture('planted'), ...change }, GAME_SENDER);
    assert.strictEqual(answer.ok, false, JSON.stringify(change));
  }

  assert.deepStrictEqual(Object.keys(ext.data), ['weapons']);
  assert.deepStrictEqual(stored(ext), ['mine']);
});

test('only the viewer page may clear, import or fetch', async () => {
  const ext = withWeapons();
  const others = [
    GAME_SENDER,
    { id: EXT_ID, url: `chrome-extension://${EXT_ID}/other.html` },
    { id: 'other', url: VIEWER_SENDER.url },
  ];

  for (const sender of others) {
    for (const msg of [
      { type: 'GBF_CLEAR' },
      { type: 'GBF_IMPORT', data: { weapons: [{ instance_id: 'planted' }] } },
      { type: 'FETCH_DB', url: 'https://gbf.wiki/x' },
    ]) {
      assert.strictEqual((await ext.send(msg, sender)).ok, false, msg.type);
    }
  }

  assert.deepStrictEqual(stored(ext), ['mine']);
  assert.deepStrictEqual(ext.fetched, []);
});

test('the viewer may fetch from gbf.wiki and nowhere else', async () => {
  const ext = createExtension();
  const fetchDB = url => ext.send({ type: 'FETCH_DB', url }, VIEWER_SENDER);

  for (const url of [
    'https://example.com/', 'http://gbf.wiki/x', 'https://gbf.wiki.example.com/',
    'https://gbf.wiki@example.com/', 'file:///etc/passwd', 'not a url', undefined,
  ]) {
    assert.strictEqual((await fetchDB(url)).ok, false, String(url));
  }
  assert.deepStrictEqual(ext.fetched, []);

  assert.strictEqual((await fetchDB('https://gbf.wiki/Special:CargoExport?x=1')).ok, true);
  assert.deepStrictEqual(ext.fetched, ['https://gbf.wiki/Special:CargoExport?x=1']);
});

test('every message gets an answer', async () => {
  const ext = createExtension();
  for (const msg of [{ type: 'NOPE' }, {}, null]) {
    assert.strictEqual((await ext.send(msg, VIEWER_SENDER)).ok, false);
  }

  ext.storage.failNextSet = 'disk full';
  assert.deepStrictEqual(await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER), { ok: false, error: 'disk full' });
});

test('import adds only unknown IDs and keeps a valid place', async () => {
  const ext = createExtension({ weapons: [{ instance_id: 'mine', level: 5 }] });
  const data = {
    weapons: [
      { instance_id: 'mine', level: 1 },
      { instance_id: 'boxed', place: 'stash:2' },
      { instance_id: 'boxed', place: 'inventory' },
      { instance_id: 'odd', place: '<b>here</b>' },
      { instance_id: 7 },
    ],
    summons: [{ instance_id: 's' }],
  };

  const answer = await ext.send({ type: 'GBF_IMPORT', data }, VIEWER_SENDER);

  assert.deepStrictEqual(answer, { ok: true, added: 4 });
  assert.deepStrictEqual(ext.data.weapons, [
    { instance_id: 'mine', level: 5 },
    { instance_id: 'boxed', place: 'stash:2' },
    { instance_id: 'odd', place: 'inventory' },
    { instance_id: '7', place: 'inventory' },
  ]);
  assert.strictEqual(ext.data.summons.length, 1);
});

test('import rejects non-arrays and items without an ID', async () => {
  const ext = withWeapons();
  const good = [{ instance_id: 'new' }];
  const bad = [
    null,
    [],
    { weapons: good, summons: {} },
    { weapons: good, summons: 'x' },
    { weapons: [...good, {}] },
    { weapons: [...good, { instance_id: '' }] },
    { weapons: [...good, null] },
  ];

  for (const data of bad) {
    const answer = await ext.send({ type: 'GBF_IMPORT', data }, VIEWER_SENDER);
    assert.strictEqual(answer.ok, false, JSON.stringify(data));
  }

  assert.deepStrictEqual(stored(ext), ['mine']);
});

test('an imported item is deleted only by a complete scan of its place', async () => {
  const ext = createExtension();
  const page = createPage(ext);
  const data = { weapons: [{ instance_id: 'gone' }, { instance_id: 'boxed', place: 'stash:1' }] };
  await ext.send({ type: 'GBF_IMPORT', data }, VIEWER_SENDER);

  await browseInventory(page, 'weapon', ids('w', 1, 2));

  assert.deepStrictEqual(stored(ext), ['boxed', 'w1', 'w2']);
});
