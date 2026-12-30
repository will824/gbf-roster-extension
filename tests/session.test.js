'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage, VIEWER_SENDER } = require('./harness');
const { ids, browseInventory } = require('./game');

const count = ext => ext.session.data.session_added;
const browse = (ext, all) => browseInventory(createPage(ext), 'weapon', all);

test('items captured as new are counted once', async () => {
  const ext = createExtension();

  await browse(ext, ids('w', 1, 30));
  await browse(ext, ids('w', 1, 30));

  assert.strictEqual(count(ext), 30);
  assert.ok(!('session_added' in ext.data), 'nothing in local storage');
});

test('the count survives a service worker stop', async () => {
  const first = createExtension();
  await browse(first, ids('w', 1, 3));

  const woken = createExtension({}, { storage: first.storage, session: first.session });
  await browse(woken, ids('w', 1, 5));

  assert.strictEqual(count(woken), 5);
});

test('a browser restart starts from nothing', async () => {
  const before = createExtension();
  await browse(before, ids('w', 1, 3));

  const after = createExtension({}, { storage: before.storage });
  await browse(after, ids('w', 1, 4));

  assert.strictEqual(count(after), 1);
});

test('Clear sets the count to 0', async () => {
  const ext = createExtension();
  await browse(ext, ids('w', 1, 3));

  await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER);

  assert.strictEqual(count(ext), 0);
});

test('a capture that could not be saved is not counted', async () => {
  const ext = createExtension();
  ext.storage.failNextSet = 'disk full';

  await browse(ext, ids('w', 1, 3));

  assert.strictEqual(ext.data.weapons, undefined);
  assert.strictEqual(count(ext), undefined);
});

test('the old count in local storage is removed on update', async () => {
  const ext = createExtension({ session_added: 12, weapons: [{ instance_id: 'mine' }] });

  await ext.install();

  assert.deepStrictEqual(Object.keys(ext.data), ['weapons']);
});
