// Pause: nothing that was asked for before or during it is saved

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, GAME_SENDER } = require('./harness');
const { openViewer } = require('./dom');
const { ids, listPage, inventoryPath, stashPath, browseInventory } = require('./game');

const stored = ext => (ext.data.weapons || []).map(i => i.instance_id).sort();
const gift = { id: '5', item_kind_id: '1', item_id: '1040000000', item_image_id: '1040000000', rarity: '4', number: '1', received_at: '0' };
const savedGift = { instance_id: 'crate:5', master_id: '1040000000', place: 'crate:list' };

// Every kind of capture: what the game answers, and what saving it would do
const CAPTURES = {
  'an inventory page':   [inventoryPath('weapon', 1), listPage('weapon', ['new'], 1)],
  'an empty stash':      [stashPath('weapon', '7', 1), listPage('weapon', [], 1)],
  'a party list':        ['/party/weapon/1', { list: listPage('weapon', ['new'], 1).list }],
  'a crate page':        ['/present/list/1/0/1/0', { list: [{ ...gift, id: '6' }], count: 1, last: 1 }],
  'an empty crate page': ['/present/list/1/0/1/0', { list: [], count: 0, last: 0 }],
  'a pick-up':           ['/present/receive', { presents: gift, already_received: [], expired_present: [] }, 'POST'],
};
const KEPT = ['boxed', 'crate:5', 'mine'];
const roster = () => ({ weapons: [
  { instance_id: 'mine', master_id: '1', place: 'inventory', last_seen: 1 },
  { instance_id: 'boxed', master_id: '1', place: 'stash:7', last_seen: 1 }, savedGift,
] });

// The viewer's button, on the storage of an extension
let toggles = 0;
const toggle = (ext, sync_enabled) => ext.storage.set({ sync_enabled, sync_session: `s${++toggles}` });
const pause  = ext => toggle(ext, false);
const resume = ext => toggle(ext, true);

for (const [name, [path, response, method = 'GET']] of Object.entries(CAPTURES)) {
  for (const via of ['fetch', 'body', 'xhr']) {
    test(`${name} through ${via}: saved while syncing, never after a pause`, async () => {
      const setup = () => {
        const ext = createExtension(roster());
        ext.clock.now += 1000;
        return { ext, page: createPage(ext) };
      };

      // the answer works at all
      const usual = setup();
      await (await usual.page.request(path, response, { method, via })).answer();
      assert.notDeepEqual(stored(usual.ext), KEPT);

      // asked before the pause, answered during it and after Resume
      for (const steps of [[pause], [pause, resume], [pause, resume, pause, resume]]) {
        const { ext, page } = setup();
        const request = await page.request(path, response, { method, via });
        for (const step of steps) await step(ext);
        await request.answer();
        assert.deepEqual(stored(ext), KEPT, `${steps.length} steps`);
      }

      // asked during the pause, answered after Resume
      const { ext, page } = setup();
      await pause(ext);
      const request = await page.request(path, response, { method, via });
      await resume(ext);
      await request.answer();
      assert.deepEqual(stored(ext), KEPT);

      // and the next request counts again
      await (await page.request(path, response, { method, via })).answer();
      assert.notDeepEqual(stored(ext), KEPT);
    });
  }

  test(`${name}: a tab that heard nothing of the pause saves nothing`, async () => {
    for (const steps of [[pause], [pause, resume]]) {
      const ext = createExtension(roster());
      ext.clock.now += 1000;
      const page = createPage(ext);
      page.deaf = true;                       // a frozen tab gets no storage events
      for (const step of steps) await step(ext);

      await (await page.request(path, response, { method })).answer();
      assert.equal(page.sent.length, 1, 'the page did not know');
      assert.deepEqual(stored(ext), KEPT);

      // The refusal tells it the present state
      if (steps.length === 2) {
        await (await page.request(path, response, { method })).answer();
        assert.notDeepEqual(stored(ext), KEPT);
      }
    }
  });
}

test('an answer is still refused after the service worker stopped', async () => {
  const ext = createExtension(roster());
  const page = createPage(ext);
  page.deaf = true;
  const request = await page.request(...CAPTURES['an empty stash']);
  await pause(ext);
  await resume(ext);
  page.extension = createExtension({}, { storage: ext.storage, session: ext.session });

  await request.answer();

  assert.deepEqual(stored(ext), KEPT);
});

test('a pause while captures wait in the queue stops those not yet saved', async () => {
  const ext = createExtension(roster());
  const page = createPage(ext);
  const all = ids('w', 1, 60);

  // The save of page 1 is under way when the pause is stored
  const set = ext.storage.set;
  ext.storage.set = async values => {
    ext.storage.set = set;
    await set(values);
    await pause(ext);
  };
  await browseInventoryAtOnce(page, all);

  assert.deepEqual(stored(ext), [...KEPT, ...all.slice(0, 20)].sort());
});

async function browseInventoryAtOnce(page, all) {
  await Promise.all([1, 2, 3].map(n => page.browse(inventoryPath('weapon', n), listPage('weapon', all, n))));
}

test('a page opened while paused stays silent, and works after Resume', async () => {
  const ext = createExtension(roster());
  await pause(ext);
  const page = createPage(ext);

  await browseInventory(page, 'weapon', ['new']);
  assert.deepEqual(page.sent, []);
  await resume(ext);
  await browseInventory(page, 'weapon', ['new']);

  assert.ok(stored(ext).includes('new'));
});

test('a request sent before the page knows the state counts from the first state it hears', async () => {
  for (const [first, saved] of [[resume, true], [pause, false]]) {
    const ext = createExtension(roster());
    await first(ext);
    const page = createPage(ext, { slow: true });
    const request = await page.request(...CAPTURES['a party list']);
    page.greet();
    await request.answer();
    assert.equal(stored(ext).includes('new'), saved);
  }
});

test('an XHR made before a pause and sent after Resume counts', async () => {
  const ext = createExtension(roster());
  const page = createPage(ext);
  const xhr = new page.window.XMLHttpRequest();
  await pause(ext);
  await resume(ext);

  await page.browseXHR(...CAPTURES['a party list'], { xhr });

  assert.ok(stored(ext).includes('new'));
});

test('a pause set by an earlier version holds, and Resume ends it', async () => {
  const ext = createExtension({ ...roster(), sync_enabled: false });
  const page = createPage(ext);
  const request = await page.request(...CAPTURES['a party list']);
  await request.answer();
  assert.deepEqual(page.sent, []);
  await resume(ext);
  await browseInventory(page, 'weapon', ['new']);
  assert.ok(stored(ext).includes('new'));
});

test('messages of the script of an earlier version are refused', async () => {
  const ext = createExtension(roster());
  // what 1.2.0 sent for a sparse row: defaults for all that was missing
  const items = [{ instance_id: 'mine', master_id: '1', level: 0, evolution: 0, rarity: '' }];
  for (const message of [
    { type: 'GBF_ITEMS', category: 'weapons', place: null, items },
    { type: 'GBF_ITEMS', category: 'weapons', place: 'stash:7', items: [], pagination: { current: 1, last: 0, count: 0, sort: 's' }, filtered: false },
    { type: 'GBF_CRATE_RECEIVED', ids: ['crate:5'] },
  ]) {
    const before = structuredClone(ext.data);
    assert.equal((await ext.send(message, GAME_SENDER)).ok, false);
    assert.deepEqual(ext.data, before);
    assert.equal((await ext.send({ ...message, session: null }, GAME_SENDER)).ok, true);
  }
});

test('the viewer marks every pause and Resume with a new session', async () => {
  const ui = await openViewer({ sync_enabled: true });
  const button = ui.get('sync-toggle-btn');
  const label = () => ui.get('sync-toggle-label').textContent;

  button.click();
  await ui.settle();
  assert.equal(label(), 'Paused');
  button.click();
  await ui.settle();
  assert.equal(label(), 'Syncing');

  const [first, second] = ui.writes.filter(values => 'sync_enabled' in values);
  assert.deepEqual([first.sync_enabled, second.sync_enabled], [false, true]);
  assert.ok(first.sync_session && second.sync_session && first.sync_session !== second.sync_session);
});
