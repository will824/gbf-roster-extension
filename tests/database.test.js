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
  [{ name: 'no id' }, { id: 1040000000 }],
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

    assert.deepStrictEqual(answer, { ok: true, data: wiki });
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
  ] });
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
