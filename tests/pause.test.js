// Pause: nothing that was asked for before or during it is saved

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, GAME_SENDER, VIEWER_SENDER } = require('./harness');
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

// What the viewer's button sends
const toggle = (ext, enabled) => ext.send({ type: 'GBF_SYNC', enabled }, VIEWER_SENDER);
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

test('a pause waits for the save under way, and stops those that come after it', async () => {
  const ext = createExtension(roster());
  ext.clock.now += 1000;
  const page = createPage(ext);
  page.deaf = true;

  // The capture has passed the check for a pause and is reading the roster
  let started, go;
  const reading = new Promise(resolve => { started = resolve; });
  const held = new Promise(resolve => { go = resolve; });
  const { get, set } = ext.storage;
  ext.storage.get = async keys => {
    if ([].concat(keys).includes('weapons')) { started(); await held; }
    return get(keys);
  };
  const order = [];
  ext.storage.set = async values => {
    order.push('weapons' in values ? 'save' : values.sync_enabled);
    return set(values);
  };
  const saving = page.browse(...CAPTURES['an empty stash'].slice(0, 2));
  await reading;
  const paused = pause(ext);
  const resumed = resume(ext);
  const late = page.browse(...CAPTURES['an inventory page'].slice(0, 2));
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(order, [], 'the pause overtook the save');
  go();

  assert.deepEqual([await paused, await resumed], [{ ok: true }, { ok: true }]);
  await Promise.all([saving, late]);
  assert.deepEqual(order, ['save', false, true]);
  assert.deepEqual(stored(ext), ['crate:5', 'mine'], 'the late capture was saved');
});

test('pages seen before a pause prove nothing after it', async () => {
  for (const steps of [[pause, resume], [resume]]) {
    const all = ids('w', 1, 57);
    const ext = createExtension();
    const page = createPage(ext);
    await browseInventory(page, 'weapon', all);
    await page.browse(stashPath('weapon', '7', 1), listPage('weapon', ['boxed'], 1));
    ext.clock.now += 60_000;

    // one item leaves page 1 and another arrives while nothing is captured
    await browseInventory(page, 'weapon', all, [1]);
    for (const step of steps) await step(ext);
    assert.deepEqual(Object.keys(ext.data.scans), ['weapons/stash:7']);
    const now = [...all.slice(1), 'fresh'];
    await browseInventory(page, 'weapon', now, [2, 3]);
    assert.ok(stored(ext).includes('w21'), 'an owned item was removed');

    ext.clock.now += 60_000;
    await browseInventory(page, 'weapon', now);
    assert.deepEqual(stored(ext), [...now, 'boxed'].sort());
  }
});

test('Pause and Resume work with the storage exactly full', async () => {
  for (const extra of [{}, { sync_enabled: true, sync_session: 'an earlier one' }]) {
    const ext = createExtension({ ...roster(), ...extra });
    const page = createPage(ext);
    await browseInventory(page, 'weapon', ['a']);
    const before = structuredClone(ext.data.weapons);
    delete ext.data.error_space;                // as 1.2.0 left it
    ext.storage.quota = 20_000;

    for (const enabled of [false, true, false, true]) {
      Object.assign(ext.data, { last_updated: ext.clock.now, pad: '' });
      ext.data.pad = 'x'.repeat(ext.storage.quota - ext.storage.used());
      assert.equal(ext.storage.used(), ext.storage.quota);

      assert.deepEqual(await toggle(ext, enabled), { ok: true });
      assert.equal(ext.data.sync_enabled, enabled);
      assert.equal(ext.data.last_error, null);
    }
    assert.deepEqual(ext.data.weapons, before);
  }
});

test('only the viewer can pause', async () => {
  const ext = createExtension(roster());
  assert.equal((await ext.send({ type: 'GBF_SYNC', enabled: false }, GAME_SENDER)).ok, false);
  for (const enabled of [undefined, null, 0, 'false']) assert.equal((await toggle(ext, enabled)).ok, false);
  assert.equal('sync_enabled' in ext.data, false);
});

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

test('a request sent before the page knows the state is not captured, the next one is', async () => {
  // what happened before the tab was opened, and between its request and the answer
  for (const [before, during] of [[[], []], [[resume], []], [[pause], [resume]], [[], [pause, resume]]]) {
    for (const via of ['fetch', 'xhr']) {
      const ext = createExtension(roster());
      for (const step of before) await step(ext);
      const page = createPage(ext, { slow: true });
      const request = await page.request(...CAPTURES['an empty stash'], { via });
      const early = await page.request(...CAPTURES['a party list'], { via });
      for (const step of during) await step(ext);
      page.extension = createExtension({}, { storage: ext.storage, session: ext.session });
      page.greet();
      await request.answer();
      await early.answer();
      assert.deepEqual(stored(ext), KEPT);

      await browseInventory(page, 'weapon', ['new']);
      assert.ok(stored(ext).includes('new'));
    }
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

test('every pause and Resume has a new session', async () => {
  const ext = createExtension();
  const sessions = new Set();
  for (const step of [pause, resume, pause, resume]) {
    await step(ext);
    sessions.add(ext.data.sync_session);
  }
  assert.equal(sessions.size, 4);
  assert.equal(sessions.has(undefined), false);
});

test('the button of the viewer reacts at once and leaves the saving to the background', async () => {
  const sent = [];
  const ui = await openViewer({ sync_enabled: false }, { reply: message => (sent.push(message), { ok: true }) });
  const button = ui.get('sync-toggle-btn');
  const label = () => ui.get('sync-toggle-label').textContent;
  sent.length = 0;

  assert.equal(label(), 'Paused');
  button.click();
  assert.equal(label(), 'Syncing');
  button.click();                              // before the first answer
  assert.equal(label(), 'Paused');
  await ui.settle();

  assert.equal(label(), 'Paused');
  assert.deepEqual(structuredClone(sent), [{ type: 'GBF_SYNC', enabled: true }, { type: 'GBF_SYNC', enabled: false }]);
  assert.equal(ui.writes.some(values => 'sync_enabled' in values), false);
});
