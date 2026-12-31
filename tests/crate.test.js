'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, GAME_SENDER, VIEWER_SENDER } = require('./harness');
const { listPage } = require('./game');

const BOX = 'crate:list';
const TERM = 'crate:term';
const gift = (id, kind = 1, extra = {}) => ({
  id: String(id), item_kind_id: String(kind), item_id: kind === 2 ? '2040000000' : '1040000000',
  item_image_id: kind === 2 ? '2040000000' : '1040000001', rarity: '4', number: '1',
  received_at: '0', available: true, user_id: 'private', item_name: 'private', message: 'private',
  ...extra,
});
const saved = (id, place = BOX) => ({
  instance_id: `crate:${id}`, place, master_id: '1040000000', image_id: '1040000001',
  rarity: '4', number: 1, level: null, evolution: null, skill_level: null,
});
const bag = { instance_id: '1', master_id: '1040000000', place: 'inventory', level: 40 };
const stash = { instance_id: '2', master_id: '1040000000', place: 'stash:1', level: 50 };
const crateList = (list, count = list.length) => ({
  list, count, last: Math.ceil(count / 10), count_info: { current_count: 250 }, current: 99,
});
const range = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => gift(start + i));
const receive = presents => ({ presents, already_received: [], expired_present: [] });
const pickup = (page, presents) => page.browse('/present/receive', receive(presents), { method: 'POST' });
const ids = (ext, category = 'weapons') => (ext.data[category] || []).map(i => i.instance_id);
const scan = (ext, place = BOX) => ext.data.scans?.[`weapons/${place}`];

for (const [route, kind, place, current, filtered] of [
  ['/present/list/0/0/1', 0, BOX],
  ['/present/list/0/0/1/0', 0, BOX],
  ['/present/list/0/0/2/0', 0, BOX],
  ['/present/list/0/0/3/0', 0, BOX],
  ['/present/list/1/0/1/0', 1, BOX, 1, false],
  ['/present/list/1/0/2/0', 1, BOX, 2, false],
  ['/present/list/2/0/1/0', 2, BOX, 1, false],
  ['/present/list/1/2_4/1/0', 1, BOX, 1, true],
  ['/present/list/2/3_1/1/0', 2, BOX, 1, true],
  ['/present/term/0/0/1/0/0', 0, TERM],
  ['/present/term/1/0/1/0/0', 1, TERM, 1, false],
  ['/present/term/2/0/1/0/0', 2, TERM, 1, false],
]) {
  test(`crate route ${route} captures through Fetch and XHR`, async () => {
    for (const via of ['browse', 'browseXHR']) {
      const ext = createExtension();
      const page = createPage(ext);
      const category = kind === 2 ? 'summons' : 'weapons';
      const result = await page[via](route, crateList([gift(1, kind || 1)], 1), { method: 'GET' });
      assert.deepEqual(result, [{ ok: true }]);
      assert.deepEqual(ids(ext, category), ['crate:1']);
      assert.equal(ext.data[category][0].place, place);
      if (kind) {
        assert.equal(page.sent[0].pagination.current, current);
        assert.equal(page.sent[0].filtered, filtered);
      } else {
        assert.equal(ext.data.scans, undefined);
        assert.equal(ext.data.totals, undefined);
      }
    }
  });
}

test('non-list crate routes and incorrect methods or status are ignored', async () => {
  const ext = createExtension({ weapons: [saved(1)] });
  const page = createPage(ext);
  for (const path of [
    '/present/content/index', '/present/present_count', '/present/list/3/0/1/0',
    '/present/list/4/0/1/0', '/present/term/3/0/1/0/0', '/present/term/4/0/1/0/0',
    '/present/list/1/0/0', '/present/list/1/0/1/1', '/present/list/1//1',
    '/present/term/1/0/1/0', '/present/term/1/0/1/0/1', '/present/list/1/0/1/0/0',
    '/present/list/1/0/1/extra', '/present/receive_all', '/present/term_receive_all', '/present/receive/1',
    '//example.test/present/list/1/0/1',
  ]) {
    await page.browse(path, { ...crateList([gift(2)]), ...receive(gift(1)) });
  }
  await page.browse('/present/list/1/0/1', crateList([gift(2)]), { method: 'POST' });
  await page.browse('/present/list/1/0/1', crateList([gift(2)]), { status: 500 });
  await page.browse('/present/receive', receive(gift(1)));
  await page.browse('/present/receive', receive(gift(1)), { method: 'POST', status: 403 });
  assert.deepEqual(page.sent, []);
  assert.deepEqual(ext.data.weapons, [saved(1)]);
  // The principal negative assertions above also run on the original code.
  await pickup(page, gift(1));
  assert.deepEqual(ids(ext), []);
});

test('everything pages add only equipment, keep the namespace and save only item fields', async () => {
  const ext = createExtension({ weapons: [bag, stash, saved(98)] });
  const page = createPage(ext);
  await page.browse('/present/list/0/0/1', crateList([
    gift(1, 1, { number: '3', level: '99' }), gift(2, 2), gift(3, 3), gift(4, 4),
    gift(5, 1, { received_at: '1' }), gift(6, 2, { available: false }),
  ]));
  assert.deepEqual(ext.data.weapons, [bag, stash, saved(98), {
    ...saved(1), number: 3, last_seen: ext.clock.now,
  }]);
  assert.deepEqual(ids(ext, 'summons'), ['crate:2', 'crate:6']);
  assert.equal(ext.data.characters, undefined);
  assert.equal(ext.data.scans, undefined);
});

test('a complete crate scan only removes stale rows of its exact category and place', async () => {
  const ext = createExtension({ weapons: [bag, stash, saved(9), saved(8, TERM)], summons: [saved(7)] });
  const page = createPage(ext);
  await page.browse('/present/list/1/0/1', crateList(range(10, 19), 11));
  assert.deepEqual(scan(ext)?.pages, [1]);
  assert.ok(ids(ext).includes('crate:9'));
  ext.clock.now++;
  await page.browse('/present/list/1/0/2/0', crateList([gift(20)], 11));
  assert.ok(scan(ext)?.completed_at);
  assert.deepEqual(ids(ext), ['1', '2', 'crate:8', ...range(10, 20).map(i => `crate:${i.id}`)]);
  assert.deepEqual(ext.data.weapons.slice(0, 3), [bag, stash, saved(8, TERM)]);
  assert.deepEqual(ext.data.summons, [saved(7)]);
  assert.equal(ext.data.totals.weapons[BOX], 11);
});

test('skipped pages, filtered pages and changes in totals cannot complete a crate scan', async () => {
  const ext = createExtension({ weapons: [saved(9)] });
  const page = createPage(ext);
  await page.browse('/present/list/1/0/2/0', crateList([gift(20)], 11));
  assert.equal(scan(ext), undefined);
  await page.browse('/present/list/1/0/1', crateList(range(10, 19), 21));
  await page.browse('/present/list/1/0/3/0', crateList([gift(30)], 21));
  await page.browse('/present/list/1/2_4/2/0', crateList(range(20, 29), 21));
  assert.deepEqual(scan(ext)?.pages, [1, 3]);
  assert.equal(scan(ext).completed_at, 0);
  assert.ok(ids(ext).includes('crate:20'));
  assert.ok(ids(ext).includes('crate:9'));
  await page.browse('/present/list/1/0/2/0', crateList(range(20, 29), 20));
  assert.equal(scan(ext), undefined);
  assert.ok(ids(ext).includes('crate:9'));
  ext.clock.now++;
  await page.browse('/present/list/1/0/1', crateList(range(10, 19), 20));
  await page.browse('/present/list/1/0/2', crateList(range(20, 29), 20));
  assert.ok(scan(ext)?.completed_at);
  assert.ok(!ids(ext).includes('crate:9'));
});

test('only a valid empty unfiltered page one empties its crate category and place', async () => {
  const ext = createExtension({ weapons: [bag, stash, saved(9), saved(8, TERM)], summons: [saved(7, TERM)] });
  const page = createPage(ext);
  for (const [route, body] of [
    ['/present/term/0/0/1/0/0', crateList([])],
    ['/present/term/1/2_4/1/0/0', crateList([])],
    ['/present/term/1/0/2/0/0', crateList([])],
    ['/present/term/1/0/1/0/0', { list: [], count: false, last: 0 }],
    ['/present/term/1/0/1/0/0', crateList([gift(99, 3)], 0)],
    ['/present/term/1/0/1/0/0', { list: [], count: 0, last: 1 }],
  ]) {
    await page.browse(route, body);
    assert.deepEqual(ids(ext), ['1', '2', 'crate:9', 'crate:8']);
  }
  await page.browse('/present/term/1/0/1/0/0', crateList([]));
  assert.deepEqual(ext.data.weapons, [bag, stash, saved(9)]);
  assert.deepEqual(ext.data.summons, [saved(7, TERM)]);
  assert.equal(ext.data.totals.weapons[TERM], 0);
});

test('a pickup during a scan requires page one again', async () => {
  const ext = createExtension({ weapons: [bag, stash, saved(9)] });
  const page = createPage(ext);
  await page.browse('/present/list/1/0/1', crateList(range(10, 19), 12));
  await pickup(page, gift(10));
  assert.equal(scan(ext), undefined);
  await page.browse('/present/list/1/0/2/0', crateList([gift(21)], 11));
  assert.equal(scan(ext), undefined);
  assert.ok(ids(ext).includes('crate:9'));
  assert.ok(!ids(ext).includes('crate:10'));

  ext.clock.now++;
  await page.browse('/present/list/1/0/1', crateList(range(11, 20), 11));
  await page.browse('/present/list/1/0/2/0', crateList([gift(21)], 11));
  assert.ok(scan(ext)?.completed_at);
  assert.ok(!ids(ext).includes('crate:9'));
  assert.deepEqual(ext.data.weapons.slice(0, 2), [bag, stash]);
});

test('a duplicate row on a crate page invalidates its scan evidence', async () => {
  const ext = createExtension({ weapons: [saved(9)] });
  const page = createPage(ext);
  await page.browse('/present/list/1/0/1', crateList(range(10, 19), 12));
  await page.browse('/present/list/1/0/2', crateList([gift(20), gift(20)], 12));
  assert.equal(scan(ext), undefined);
  assert.ok(ids(ext).includes('crate:9'));
  assert.ok(ids(ext).includes('crate:20'));
});

test('a successful pickup removes only the named crate rows, for one or many gifts', async () => {
  const ext = createExtension({ weapons: [bag, stash, saved(1), saved(3, TERM), saved(4)], summons: [saved(2)] });
  const page = createPage(ext);
  await pickup(page, gift(1));
  assert.deepEqual(ids(ext), ['1', '2', 'crate:3', 'crate:4']);
  await page.browseXHR('/present/receive', receive([gift(2, 2), gift(3), gift(4, 3)]));
  assert.deepEqual(ext.data.weapons, [bag, stash, saved(4)]);
  assert.deepEqual(ids(ext, 'summons'), []);
  assert.deepEqual(page.sent[1], { type: 'GBF_CRATE_RECEIVED', ids: ['crate:2', 'crate:3'], session: null });
});

test('unrecognized or unsuccessful pickups remove nothing', async () => {
  const ext = createExtension({ weapons: [saved(1), saved(2)] });
  const page = createPage(ext);
  for (const body of [
    { presents: gift(1) }, { ...receive(gift(1)), already_received: [gift(1)] },
    { ...receive(gift(1)), expired_present: [gift(1)] },
    { ...receive(gift(1)), expired_present: false },
    receive([gift(1), { item_kind_id: '1' }]), receive({ id: '2' }),
    receive({ ...gift(2), id: {} }), receive([]),
  ]) {
    await page.browse('/present/receive', body, { method: 'POST' });
    assert.deepEqual(ids(ext), ['crate:1', 'crate:2']);
  }
  assert.deepEqual(page.sent, []);
  await pickup(page, gift(1));
  assert.deepEqual(ids(ext), ['crate:2']);
});

// ── Receive all ────────────────────────────────────────────────────────────

// As recorded in the game: the gifts are always a list, every kind is mixed in, and
// the ordinary crate leaves `expired_present` out.
const RECEIVE_ALL = {
  '/present/receive_all': presents => ({ skins: [], duplicate_key: [], already_received: [], presents }),
  '/present/term_receive_all': presents => ({
    skins: [], duplicate_key: [], already_received: [], expired_present: [], presents,
  }),
};
const other = (id, kind, extra) => ({
  id: String(id), user_id: '1', message_id: '1', general_index: '0', item_kind_id: String(kind), item_id: '1',
  number: '1', received_at: '1', ...extra,
});
const { item_id, ...noItem } = other(24, 9);
const MIXED = [
  other(20, 4), other(21, 7, { item_id: null }), gift(1), other(22, 8, { item_id: '' }), gift(2, 2),
  other(23, 55, { item_id: 'a_b' }), noItem, gift(3), other(25, 10, { item_id: { a: 1 } }),
];

for (const [path, answer] of Object.entries(RECEIVE_ALL)) {
  test(`${path} removes the weapons and summons among other gifts`, async () => {
    for (const via of ['browse', 'browseXHR']) {
      const ext = createExtension({
        weapons: [bag, stash, saved(1), saved(3, TERM), saved(4), saved(20)], summons: [saved(2), saved(5)],
      });
      const page = createPage(ext);
      await page[via](path, answer(MIXED), { method: 'POST' });
      assert.deepEqual(page.sent, [{ type: 'GBF_CRATE_RECEIVED', ids: ['crate:1', 'crate:2', 'crate:3'], session: null }]);
      assert.deepEqual(ext.data.weapons, [bag, stash, saved(4), saved(20)]);
      assert.deepEqual(ids(ext, 'summons'), ['crate:5']);
    }
  });

  test(`${path} without a weapon or summon, or not confirmed, removes nothing`, async () => {
    const ext = createExtension({ weapons: [saved(1), saved(20)] });
    const page = createPage(ext);
    const whole = answer([gift(1)]);
    const { presents, ...noGifts } = whole;
    for (const body of [
      answer([other(20, 4), noItem]), answer([]), noGifts, answer(gift(1)), answer(null),
      ...[[gift(1)], null, false, {}, ''].flatMap(list => [
        { ...whole, already_received: list }, { ...whole, expired_present: list },
      ]),
    ]) {
      await page.browse(path, body, { method: 'POST' });
      assert.deepEqual(page.sent, [], JSON.stringify(body).slice(0, 180));
    }
    await page.browse(path, whole, { method: 'POST', status: 500 });
    await page.browse(path, whole, { method: 'GET' });
    assert.deepEqual(page.sent, []);
    // a list that is left out means none
    await page.browse(path, { presents: [gift(1)] }, { method: 'POST' });
    assert.deepEqual(ids(ext), ['crate:20']);
  });
}

test('asking whether to receive all picks nothing up', async () => {
  const ext = createExtension({ weapons: [saved(1)] });
  const page = createPage(ext);
  for (const path of [
    '/present/receive_all_confirm/4/0/0', '/present/term_receive_all_confirm/4/0/0',
    '/present/receive_all/1', '/present/term_receive',
  ]) {
    for (const method of ['GET', 'POST']) await page.browse(path, receive([gift(1)]), { method });
  }
  assert.deepEqual(page.sent, []);
  assert.deepEqual(ids(ext), ['crate:1']);
});

test('pickups serialize with saves and late pages cannot restore a picked-up gift across worker restarts', async () => {
  const ext = createExtension({ weapons: [bag, stash] });
  const page = createPage(ext);
  const old = crateList([gift(1), gift(10)]);
  await Promise.all([page.browse('/present/list/1/0/1', old), pickup(page, gift(1))]);
  assert.deepEqual(ids(ext), ['1', '2', 'crate:10']);

  const restarted = createExtension({}, { storage: ext.storage, session: ext.session });
  const late = createPage(restarted);
  await late.browse('/present/list/1/0/1', old);
  await late.browse('/present/term/0/0/1/0/0', crateList([gift(1), gift(20)]));
  assert.deepEqual(ids(restarted), ['1', '2', 'crate:10', 'crate:20']);
  assert.deepEqual(restarted.data.weapons.slice(0, 2), [bag, stash]);
});

test('a pickup that wins the race against the first save still suppresses the old ID', async () => {
  const ext = createExtension();
  const page = createPage(ext);
  await pickup(page, gift(1));
  await page.browse('/present/list/0/0/1', crateList([gift(1), gift(2)]));
  assert.deepEqual(ids(ext), ['crate:2']);
});

test('crate captures and pickups honor Pause, including messages that race the sync relay', async () => {
  const ext = createExtension({ weapons: [saved(1)] });
  const page = createPage(ext);
  page.deaf = true;
  await ext.storage.set({ sync_enabled: false });
  await pickup(page, gift(1));
  await page.browse('/present/list/1/0/1', crateList([gift(2)]));
  assert.deepEqual(ext.data.weapons, [saved(1)]);
  assert.equal(page.sent.length, 1, 'the first refusal tells the page');

  await ext.storage.set({ sync_enabled: true });
  await pickup(page, gift(1));
  await page.browse('/present/list/1/0/1', crateList([gift(2)]));
  assert.equal(page.sent.length, 1);
  assert.deepEqual(ext.data.weapons, [saved(1)]);

  page.window.postMessage({ __gbfRosterSync: true, syncEnabled: true });
  await page.browse('/present/list/1/0/1', crateList([gift(2)]));
  assert.deepEqual(ids(ext), ['crate:2']);
});

test('crate messages refuse forged senders, fields, IDs and oversized arrays', async () => {
  const ext = createExtension({ weapons: [bag, stash, saved(1)] });
  const { place, level, evolution, skill_level, ...item } = saved(8);
  const capture = { type: 'GBF_ITEMS', category: 'weapons', items: [item], place, session: null };
  const picked = { type: 'GBF_CRATE_RECEIVED', ids: ['crate:1'], session: null };
  for (const msg of [capture, picked]) {
    for (const sender of [VIEWER_SENDER, { ...GAME_SENDER, id: 'other' }, { ...GAME_SENDER, tab: null }]) {
      assert.equal((await ext.send(msg, sender)).ok, false);
    }
  }
  for (const msg of [
    { ...capture, category: 'characters' }, { ...capture, place: 'crate:fake' },
    { ...capture, items: [{ ...item, instance_id: '1' }] },
    { ...capture, items: [{ ...item, message: 'private' }] },
    { ...capture, items: [{ ...item, instance_id: 'crate:1/x' }] },
    { ...capture, items: [{ ...item, number: '1' }] },
    { ...capture, items: [{ ...item, master_id: '0'.repeat(200) }] },
    { ...capture, items: Array(11).fill(item) },
    { ...capture, pagination: { current: 1, last: 0, count: 0 }, filtered: false },
    { ...capture, filtered: false },
    { ...capture, place: 'inventory' }, { ...capture, place: 'stash:1' },
    { ...picked, ids: ['1'] }, { ...picked, ids: ['crate:1', '2'] },
    { ...picked, ids: ['crate:1\n'] }, { ...picked, ids: [{ id: 'crate:1' }] },
    { ...picked, ids: ['crate:' + '1'.repeat(200)] }, { ...picked, ids: Array(1001).fill('crate:1') },
    { ...picked, ids: [] }, { ...picked, ids: 'crate:1' }, { ...picked, presents: [gift(1)] },
  ]) {
    assert.equal((await ext.send(msg, GAME_SENDER)).ok, false, JSON.stringify(msg).slice(0, 180));
  }
  assert.deepEqual(ext.data.weapons, [bag, stash, saved(1)]);
  assert.equal((await ext.send(picked, GAME_SENDER)).ok, true);
});

test('even a legacy non-crate row with a reserved ID is untouched by crate events', async () => {
  const legacy = { ...bag, instance_id: 'crate:1' };
  const ext = createExtension({ weapons: [legacy, stash] });
  const page = createPage(ext);
  await page.browse('/present/list/1/0/1', crateList([gift(1)]));
  await pickup(page, gift(1));
  assert.deepEqual(ext.data.weapons, [legacy, stash]);
  assert.deepEqual(page.sent.map(msg => msg.type), ['GBF_ITEMS', 'GBF_CRATE_RECEIVED']);
});

test('the roster export shape survives Clear and import without crossing namespaces', async () => {
  const ext = createExtension({ weapons: [bag, stash] });
  const page = createPage(ext);
  await page.browse('/present/list/1/0/1', crateList([gift(1, 1, { number: '3' })]));
  await page.browse('/present/term/2/0/1/0/0', crateList([gift(3, 2)]));
  const snapshot = { type: 'gbf_roster', characters: [], weapons: ext.data.weapons, summons: ext.data.summons };
  assert.deepEqual(snapshot.weapons.map(i => i.instance_id), ['1', '2', 'crate:1']);
  assert.equal((await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER)).ok, true);
  assert.deepEqual(ids(ext), []);
  const imported = await ext.send({ type: 'GBF_IMPORT', data: JSON.parse(JSON.stringify(snapshot)) }, VIEWER_SENDER);
  assert.equal(imported.added, 4);
  assert.deepEqual(ext.data.weapons[2], snapshot.weapons[2]);
  assert.deepEqual(ext.data.summons, snapshot.summons);

  const forged = await ext.send({ type: 'GBF_IMPORT', data: { weapons: [
    { ...bag, level: 99, place: BOX }, { ...stash, level: 99, place: TERM },
    { ...bag, instance_id: 'crate:1' }, { ...bag, instance_id: 'crate:bogus', place: BOX },
    { ...bag, instance_id: '99', place: BOX },
  ], characters: [saved(99)] } }, VIEWER_SENDER);
  assert.equal(forged.ok, false);
  assert.deepEqual(ids(ext), ['1', '2', 'crate:1']);
  assert.equal(ext.data.weapons[0].level, 40);

  // A 1.2.0 export has ordinary instance IDs and no crate metadata.
  await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER);
  const oldExport = { type: 'gbf_roster', weapons: [{ ...bag, evolution: 0 }, { ...stash, evolution: 1 }] };
  await ext.send({ type: 'GBF_IMPORT', data: oldExport }, VIEWER_SENDER);
  assert.deepEqual(ext.data.weapons, oldExport.weapons);
  await page.browse('/weapon/list/1', listPage('weapon', ['1'], 1));
  assert.deepEqual(ids(ext), ['1', '2']);
});
