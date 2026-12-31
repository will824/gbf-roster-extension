// A save that failed is shown until a later one succeeds

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, VIEWER_SENDER } = require('./harness');
const { openViewer } = require('./dom');
const { ids, listPage, inventoryPath } = require('./game');

const QUOTA = 60_000;
const stored = ext => (ext.data.weapons || []).map(i => i.instance_id);
const browse = (ext, all, n = 1) => createPage(ext).browse(inventoryPath('weapon', n), listPage('weapon', all, n));

// What a viewer opened now would show
async function notice(ext) {
  const ui = await openViewer(structuredClone(ext.data), { session: structuredClone(ext.session.data) });
  const bar = ui.get('save-error');
  return bar.classList.contains('hidden') ? null : bar.textContent;
}

function fill(ext) {
  ext.storage.quota = QUOTA;
  ext.data.pad = '';
  ext.data.pad = 'x'.repeat(QUOTA - ext.storage.used());
  assert.equal(ext.storage.used(), QUOTA);
}

test('a save that fails with the storage exactly full is shown until one succeeds', async () => {
  const ext = createExtension();
  await browse(ext, ids('w', 1, 5));
  assert.equal(await notice(ext), null);
  fill(ext);

  for (let i = 0; i < 3; i++) {
    const [answer] = await browse(ext, ids('w', 1, 25), 2);
    assert.equal(answer.ok, false);
    assert.match(await notice(ext), /Last save failed .*quota/);
  }
  assert.deepEqual(stored(ext), ids('w', 1, 5));

  // still there after the browser was closed, when session storage is empty
  const later = createExtension({}, { storage: ext.storage });
  assert.match(await notice(later), /quota/);

  delete ext.data.pad;
  await browse(later, ids('w', 1, 25), 2);
  assert.equal(stored(later).length, 10);
  assert.equal(await notice(later), null);

  // and the next failure has room again
  fill(later);
  await browse(later, ids('w', 1, 45), 3);
  assert.match(await notice(createExtension({}, { storage: later.storage })), /quota/);
});

test('a storage filled by an earlier version, with no room for the error, still shows it', async () => {
  const ext = createExtension({ weapons: [{ instance_id: 'mine', master_id: '1' }], last_error: null });
  fill(ext);

  await browse(ext, ids('w', 1, 5));
  assert.match(await notice(ext), /quota/);

  delete ext.data.pad;
  await browse(ext, ids('w', 1, 5));
  assert.equal(await notice(ext), null);
});

test('the room kept for an error is never why a save or Clear fails', async () => {
  // As 1.2.0 left the storage: no room kept, and hardly any free
  const ext = createExtension();
  const page = createPage(ext);
  await page.browse(inventoryPath('weapon', 1), listPage('weapon', ids('w', 1, 5), 1));
  const levelUp = level => page.browse('/party/weapon/1', { list: [{ param: { id: 'w1', level } }] });
  const level = () => ext.data.weapons.find(i => i.instance_id === 'w1').level;
  const legacy = free => {
    delete ext.data.error_space;
    fill(ext);
    ext.storage.quota += free;
  };

  for (const [n, free] of [[2, 175], [3, 0], [4, 399]]) {
    legacy(free);
    const [answer] = await levelUp(n);
    assert.deepEqual(answer, { ok: true }, `${free} bytes free`);
    assert.equal(level(), n);
    assert.equal(await notice(ext), null);
  }

  // the room of an earlier save is given back when a save needs it
  delete ext.data.pad;
  await levelUp(5);
  fill(ext);
  assert.equal((await levelUp(100))[0].ok, true);
  assert.equal(level(), 100);

  // and Clear works, also on a roster that is empty already
  legacy(0);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER), { ok: true });
    legacy(0);
  }
  assert.deepEqual(stored(ext), []);

  // with room again, the next save keeps some
  delete ext.data.pad;
  await levelUp(1);
  assert.equal(ext.data.error_space.length, 400);
});

test('imports, Clear and pick-ups report a failed save too, and a good one ends it', async () => {
  const gift = { id: '5', item_kind_id: '1' };
  const SAVES = {
    import: ext => ext.send({ type: 'GBF_IMPORT', data: { weapons: [{ instance_id: 'new', master_id: '1' }] } }, VIEWER_SENDER),
    clear:  ext => ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER),
    pickup: async ext => (await createPage(ext).browse('/present/receive',
      { presents: gift, already_received: [], expired_present: [] }, { method: 'POST' }))[0],
  };
  for (const [name, save] of Object.entries(SAVES)) {
    const ext = createExtension({ weapons: [{ instance_id: 'crate:5', master_id: '1', place: 'crate:list' }] });

    ext.storage.failNextSet = 'disk full';
    assert.equal((await save(ext)).ok, false, name);
    assert.match(await notice(ext), /disk full/, name);

    assert.equal((await save(ext)).ok, true, name);
    assert.equal(await notice(ext), null, name);
  }
});

test('an open viewer shows the error as it comes, from either storage, and drops it', async () => {
  const error = { message: 'quota exceeded', at: 1 };
  for (const [area, key] of [['local', 'last_error'], ['session', 'save_error']]) {
    const ui = await openViewer({ weapons: [{ instance_id: 'a', master_id: '1' }] });
    const bar = ui.get('save-error');
    assert.equal(bar.classList.contains('hidden'), true);

    ui.change({ [key]: error }, area);
    assert.equal(bar.classList.contains('hidden'), false);
    assert.match(bar.textContent, /quota exceeded/);

    ui.change({ [key]: area === 'local' ? null : undefined }, area);
    assert.equal(bar.classList.contains('hidden'), true);
  }
});

test('one storage without the error does not hide the one that has it', async () => {
  const ui = await openViewer();
  const hidden = () => ui.get('save-error').classList.contains('hidden');
  ui.change({ save_error: { message: 'full', at: 1 } }, 'session');
  ui.change({ last_error: { message: 'full', at: 1 } });
  ui.change({ last_error: null });
  assert.equal(hidden(), false);
  ui.change({ save_error: undefined }, 'session');
  assert.equal(hidden(), true);
});

test('a session count that cannot be kept is not a failed save', async () => {
  const ext = createExtension();
  ext.session.failNextSet = 'session storage full';

  const [answer] = await browse(ext, ids('w', 1, 5));

  assert.equal(answer.ok, true);
  assert.equal(await notice(ext), null);
});

test('a pause that cannot be stored is not shown as one', async () => {
  const ui = await openViewer({ sync_enabled: true }, { reply: () => ({ ok: false, error: 'quota exceeded' }) });
  ui.get('sync-toggle-btn').click();
  await ui.settle();
  assert.equal(ui.get('sync-toggle-label').textContent, 'Syncing');
  assert.match(ui.get('status-bar').textContent, /quota exceeded/);
});
