'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, VIEWER_SENDER } = require('./harness');

const URL_WEAPONS = 'https://gbf.wiki/Special:CargoExport?tables=weapons';

const UNUSABLE = [
  [[], 'it has no rows'],
  [{}, 'it has no rows'],
  [null, 'it is not a table'],
  ['weapons', 'it is not a table'],
  [[{ name: 'no id' }, { id: '' }, { id: 0 }, { id: 'abc' }, null], 'no row has an ID'],
  [{ error: { code: 'x' } }, 'no row has an ID'],
  [{ 1040000000: null }, 'no row has an ID'],
];
const USABLE = [
  [{ id: '1040000000', name: 'a' }],
  [{ id: 1040000000 }],
  { 1040000000: { name: 'a' } },
  { 1040000000: 'a' },
];

const savedTables = () => ({
  db_cache_characters: { data: [{ id: '1' }], synced_at: 1 },
  db_cache_weapons:    { data: [{ id: '2' }], synced_at: 2 },
});
const importDB = (ext, data) => ext.send({ type: 'GBF_IMPORT_DB', data }, VIEWER_SENDER);

test('a wiki answer without a row with an ID is refused', async () => {
  for (const [wiki, reason] of UNUSABLE) {
    const ext = createExtension({}, { wiki });

    const answer = await ext.send({ type: 'FETCH_DB', url: URL_WEAPONS }, VIEWER_SENDER);

    assert.deepStrictEqual(answer, { ok: false, error: `the wiki answer was refused: ${reason}` }, JSON.stringify(wiki));
  }
});

test('a wiki answer with rows or keys is passed on', async () => {
  for (const wiki of USABLE) {
    const ext = createExtension({}, { wiki });

    const answer = await ext.send({ type: 'FETCH_DB', url: URL_WEAPONS }, VIEWER_SENDER);

    assert.deepStrictEqual(answer, { ok: true, data: wiki, skipped: 0 });
  }
});

test('a database file replaces only the tables that have rows', async () => {
  const ext = createExtension(savedTables());

  const answer = await importDB(ext, {
    type: 'gbf_database',
    exported_at: '2026-01-02T00:00:00.000Z',
    characters: [],
    weapons: { 3: { name: 'new' } },
    summons: [{ name: 'no id' }],
  });

  assert.deepStrictEqual(answer, { ok: true, saved: ['weapons'], refused: [
    { table: 'characters', reason: 'it has no rows' },
    { table: 'summons', reason: 'no row has an ID' },
  ], skipped: 0 });
  assert.deepStrictEqual(ext.data.db_cache_characters, savedTables().db_cache_characters);
  assert.deepStrictEqual(ext.data.db_cache_weapons, { data: { 3: { name: 'new' } }, synced_at: Date.parse('2026-01-02T00:00:00.000Z') });
  assert.strictEqual(ext.data.db_cache_summons, undefined);
});

test('an invalid export date is not saved as NaN', async () => {
  for (const exported_at of ['yesterday', {}, true, undefined, '']) {
    const ext = createExtension();

    await importDB(ext, { exported_at, weapons: [{ id: '1' }] });

    const at = ext.data.db_cache_weapons.synced_at;
    assert.ok(Number.isFinite(at), `${JSON.stringify(exported_at)} → ${at}`);
  }
});

test('a database file with nothing usable writes nothing', async () => {
  for (const data of [null, {}, { weapons: [] }]) {
    const ext = createExtension(savedTables());

    const answer = await importDB(ext, data);

    assert.strictEqual(answer.ok, false);
    assert.strictEqual(answer.error, 'nothing usable in this file');
    assert.deepStrictEqual(ext.data, savedTables());
  }
});

test('a failed database save says it could not save', async () => {
  const ext = createExtension(savedTables());
  ext.storage.failNextSet = 'disk full';

  const answer = await importDB(ext, { weapons: [{ id: '5' }] });

  assert.strictEqual(answer.error, 'could not save: disk full');
  assert.deepStrictEqual(ext.data, savedTables());
});

// Parsed like a file, so that "__proto__" is an ordinary key
const json = text => JSON.parse(text);
const BAD_IDS = [{ toString: 'x' }, ['5'], true, 'NaN', '__proto__', '1.5', -1, 0, ''];

test('a row with an unusable ID is left out and counted, from a file or the wiki', async () => {
  const rows = [{ id: '1', name: 'good' }, ...BAD_IDS.map(id => ({ id, name: 'bad' })), null, 'x', [], { id: 2 }];
  const keyed = json('{"1":{"name":"good"},"__proto__":{"name":"bad"},"NaN":{"name":"bad"},"abc":"bad","3":null,"4":5,"6":[],"7":"named"}');
  const ext = createExtension();

  const answer = await importDB(ext, { weapons: rows, summons: keyed });

  assert.deepStrictEqual(answer, { ok: true, saved: ['weapons', 'summons'], refused: [], skipped: 12 + 6 });
  assert.deepStrictEqual(ext.data.db_cache_weapons.data, [{ id: '1', name: 'good' }, { id: 2 }]);
  assert.deepStrictEqual(ext.data.db_cache_summons.data, { 1: { name: 'good' }, 7: 'named' });

  const wiki = createExtension({}, { wiki: rows });
  const fetched = await wiki.send({ type: 'FETCH_DB', url: URL_WEAPONS }, VIEWER_SENDER);
  assert.deepStrictEqual(fetched, { ok: true, data: [{ id: '1', name: 'good' }, { id: 2 }], skipped: 12 });
});

test('a table of unusable IDs is refused without stopping the others', async () => {
  const ext = createExtension(savedTables());

  const answer = await importDB(ext, { characters: [{ id: '9' }], weapons: [{ id: { toString: 'x' } }] });

  assert.deepStrictEqual(answer.saved, ['characters']);
  assert.deepStrictEqual(answer.refused, [{ table: 'weapons', reason: 'no row has an ID' }]);
  assert.deepStrictEqual(ext.data.db_cache_weapons, savedTables().db_cache_weapons);

  const wiki = createExtension({}, { wiki: [{ id: { toString: 'x' } }] });
  const fetched = await wiki.send({ type: 'FETCH_DB', url: URL_WEAPONS }, VIEWER_SENDER);
  assert.deepStrictEqual(fetched, { ok: false, error: 'the wiki answer was refused: no row has an ID' });
});

test('a saved row holds only text, numbers and lists of them', async () => {
  let deep = {};
  for (let i = 0; i < 1000; i++) deep = { deeper: deep };
  const ext = createExtension();

  await importDB(ext, { weapons: [{
    id: '1', name: { toString: 'x' }, flag: true, deep,
    race: ['Human', { toString: 'x' }, ['Erune'], 7, null], rarity: 4,
  }] });

  assert.deepStrictEqual(ext.data.db_cache_weapons.data, [{ id: '1', race: ['Human', 7], rarity: 4 }]);
});

test('a normal table is saved as it is, with nothing skipped', async () => {
  const characters = [{ id: '3040000000', name: 'Jeanne d&#039;Arc', race: ['Human', 'Erune'], type: 'Attack',
    weapon: ['Sword'], gender: null, rarity: 'SSR', element: 'Light', _pageName: 'Jeanne', note: '' }];
  const weapons = [{ id: 1040000000, name: 'Blade', series: null, type: 'Sword' }];
  const ext = createExtension();

  const answer = await importDB(ext, { characters, weapons });

  assert.strictEqual(answer.skipped, 0);
  assert.deepStrictEqual(ext.data.db_cache_characters.data, characters);
  assert.deepStrictEqual(ext.data.db_cache_weapons.data, weapons);
});

test('an export date that is not text or a number does not stop the import', async () => {
  for (const exported_at of [{ toString: 'x' }, { valueOf: 1, toString: 1 }, ['2026-01-01'], true]) {
    const ext = createExtension();

    const answer = await importDB(ext, { exported_at, weapons: [{ id: '1' }] });

    assert.strictEqual(answer.ok, true, JSON.stringify(exported_at));
    assert.ok(Number.isFinite(ext.data.db_cache_weapons.synced_at));
  }
});
