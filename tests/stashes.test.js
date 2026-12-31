// The names and numbers of the stashes: display only, apart from the roster.

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage, GAME_SENDER, VIEWER_SENDER } = require('./harness');
const { browseStash, ids, listPage, stashPath } = require('./game');

const SCREEN = '/container/content/index';
const popup  = kind => `/rest/container/popup_move_list/${kind}`;

// As recorded in the game, with made-up names
const stash = (kind, no, extra) => ({
  id: String((kind === 'weapon' ? 4000000 : 5000000) + no), type: kind, name: `${kind} box ${no}`,
  number: String(no * 10), max: 400, no: String(no), symbolmark_list: [{ id: 1 }], ...extra,
});
const byNumber = list => Object.fromEntries(list.map((entry, i) => [String(i + 1), entry]));
const screen = (weapon, summon) => ({
  display_list: { weapon: [1] }, data: '%3Cdiv%3E',
  option: { container_info: {
    list: { ...(weapon && { weapon: byNumber(weapon) }), ...(summon && { summon: byNumber(summon) }) },
    max_container_num: 6, purchased_container_num: { weapon: 1 },
  } },
});
const moveList = list => ({ list: [{ id: 0, name: 'Inventory', number: '900', max: 1000, no: '0', type: '' }, ...list] });
const saved = (no, name, count = no * 10) => ({ no, name, count });
const six = kind => [1, 2, 3, 4, 5, 6].map(no => stash(kind, no));
const setup = data => {
  const ext = createExtension(data);
  return { ext, page: createPage(ext) };
};

test('the stash screen gives the number, name and count of every stash, through Fetch and XHR', async () => {
  for (const via of ['browse', 'browseXHR']) {
    const { ext, page } = setup();
    assert.deepEqual(await page[via](SCREEN, screen(six('weapon'), [stash('summon', 1, { name: 'Summon Stash ' })]), { method: 'GET' }), [{ ok: true }]);
    assert.deepEqual(Object.keys(ext.data.stashes.weapons), [1, 2, 3, 4, 5, 6].map(no => String(4000000 + no)));
    assert.deepEqual(ext.data.stashes.weapons['4000003'], saved(3, 'weapon box 3'));
    assert.deepEqual(ext.data.stashes.summons, { 5000001: saved(1, 'Summon Stash') });
    // nothing else of the answer goes to the background, and nothing else is written
    assert.deepEqual(Object.keys(page.sent[0]).sort(), ['lists', 'session', 'type']);
    assert.deepEqual(Object.keys(page.sent[0].lists.weapons[0]).sort(), ['id', 'name', 'no', 'number', 'type']);
    assert.deepEqual(Object.keys(ext.data), ['stashes']);
  }
});

test('the list shown when moving items covers its own category, without the inventory', async () => {
  const { ext, page } = setup();
  await page.browse(SCREEN, screen(six('weapon'), six('summon')));
  await page.browse(popup('weapon'), moveList([stash('weapon', 2, { name: ' My  swords\n' })]));
  assert.deepEqual(ext.data.stashes.weapons, { 4000002: saved(2, 'My swords') });
  assert.equal(Object.keys(ext.data.stashes.summons).length, 6);

  await page.browse(popup('summon'), moveList([]));
  assert.deepEqual(ext.data.stashes.summons, {}, 'no stash left');
  assert.deepEqual(ext.data.stashes.weapons, { 4000002: saved(2, 'My swords') });
});

test('a malformed entry is skipped alone', async () => {
  const { ext, page } = setup();
  const bad = [
    { id: undefined }, { id: '' }, { id: 'abc' }, { id: '4 1' }, { id: {} }, { id: { toString: 1 } }, { id: '1'.repeat(21) }, { id: -1 },
    { type: 'summon' }, { no: undefined }, { no: 'x' }, { no: '0' }, { no: 1.5 }, { no: [1] }, { number: undefined },
    { number: '-1' }, { number: true }, { name: undefined }, { name: null }, { name: { toString: 1 } }, { name: ['a'] },
  ];
  for (const extra of bad) {
    delete ext.data.stashes;
    await page.browse(SCREEN, screen([stash('weapon', 1), stash('weapon', 2, extra), stash('weapon', 3)]));
    assert.deepEqual(Object.keys(ext.data.stashes.weapons), ['4000001', '4000003'], JSON.stringify(extra));
  }
  for (const entry of [null, 7, 'x', []]) {
    delete ext.data.stashes;
    await page.browse(popup('weapon'), moveList([entry, stash('weapon', 4)]));
    assert.deepEqual(Object.keys(ext.data.stashes.weapons), ['4000004']);
  }
  // numbers as numbers and an empty name can be used
  await page.browse(popup('weapon'), moveList([stash('weapon', 5, { id: 4000005, no: 5, number: 0, name: '' })]));
  assert.deepEqual(ext.data.stashes.weapons, { 4000005: saved(5, '', 0) });
});

test('an answer nothing can be read from leaves what is saved', async () => {
  const { ext, page } = setup();
  await page.browse(SCREEN, screen([stash('weapon', 1)], [stash('summon', 1)]));
  const before = structuredClone(ext.data.stashes);
  for (const body of [
    {}, { option: null }, { option: { container_info: { list: null } } }, { option: { container_info: { list: { weapon: 'x' } } } },
    screen([{ id: 'x' }]), screen([null], [7]),
  ]) await page.browse(SCREEN, body);
  for (const body of [{}, { list: 'x' }, { list: { 1: stash('weapon', 2) } }, moveList([{ id: 'x' }])]) await page.browse(popup('weapon'), body);
  assert.deepEqual(ext.data.stashes, before);
  assert.equal(ext.data.last_error, undefined);
});

test('a name is plain text of a limited length', async () => {
  const { ext, page } = setup();
  const html = '<img src=x onerror=alert(1)>';
  await page.browse(SCREEN, screen([
    stash('weapon', 1, { name: html }), stash('weapon', 2, { name: '😀'.repeat(200) }), stash('weapon', 3, { name: 2024 }),
    stash('weapon', 4, { name: 'x'.repeat(60) }),
  ]));
  const names = Object.values(ext.data.stashes.weapons).map(s => s.name);
  assert.deepEqual(names, [html, `${'😀'.repeat(59)}…`, '2024', 'x'.repeat(60)]);
});

test('other methods, addresses and failed answers are ignored', async () => {
  const { ext, page } = setup();
  const body = { ...screen([stash('weapon', 1)]), ...moveList([stash('weapon', 1)]) };
  for (const path of [
    '/container/content/index/1', '/container/content', '/container/content/list', '//example.test/container/content/index',
    popup('npc'), popup('weapon') + '/1', '/rest/container/popup_move_list', '/rest/container/move/weapon',
  ]) await page.browse(path, body);
  for (const path of [SCREEN, popup('weapon')]) {
    await page.browse(path, body, { method: 'POST' });
    await page.browse(path, body, { status: 500 });
  }
  assert.deepEqual(page.sent, []);
  assert.equal(ext.data.stashes, undefined);
});

test('nothing is saved while paused, or from a request sent before or during a pause', async () => {
  const { ext, page } = setup({ sync_enabled: false, sync_session: 'a' });
  const sync = enabled => ext.send({ type: 'GBF_SYNC', enabled }, VIEWER_SENDER);
  const body = screen([stash('weapon', 1)]);
  await page.browse(SCREEN, body);
  const during = await page.request(SCREEN, body);
  await sync(true);
  await during.answer();
  const before = await page.request(popup('weapon'), moveList([stash('weapon', 1)]));
  await sync(false);
  await sync(true);
  await before.answer();
  assert.deepEqual(page.sent, []);

  // a page that has not heard of the pause is refused by the background
  page.deaf = true;
  await sync(false);
  const [refused] = await page.browse(SCREEN, body);
  assert.equal(refused.stale, true);
  assert.equal(ext.data.stashes, undefined);

  await sync(true);
  page.deaf = false;
  page.window.postMessage({ __gbfRosterSync: true, syncEnabled: true, session: ext.data.sync_session });
  await page.browse(SCREEN, body);
  assert.deepEqual(ext.data.stashes, { weapons: { 4000001: saved(1, 'weapon box 1') } });
});

test('counts that contradict the saved items change no item, scan or total', async () => {
  const { ext, page } = setup({ weapons: [{ instance_id: 'old', master_id: '1', place: 'stash:4000009' }] });
  const all = ids('w', 1, 45);
  await browseStash(page, 'weapon', '4000001', ids('b', 1, 3));
  await page.browse(stashPath('weapon', '4000002', 1), listPage('weapon', all, 1));
  await page.browse(stashPath('weapon', '4000002', 2), listPage('weapon', all, 2));
  const { stashes, ...before } = structuredClone(ext.data);
  assert.equal(stashes, undefined);

  await page.browse(SCREEN, screen([
    stash('weapon', 1, { number: '0' }), stash('weapon', 2, { number: '7' }), stash('weapon', 3, { number: '99' }),
  ]));
  await page.browse(popup('weapon'), moveList([stash('weapon', 2, { number: '0' })]));
  const { stashes: names, ...after } = structuredClone(ext.data);
  assert.deepEqual(names, { weapons: { 4000002: saved(2, 'weapon box 2', 0) } });
  assert.deepEqual(after, before);

  // and the open scan goes on
  await page.browse(stashPath('weapon', '4000002', 3), listPage('weapon', all, 3));
  assert.ok(ext.data.scans['weapons/stash:4000002'].completed_at);
  assert.equal(ext.data.weapons.length, 49);
});

test('the background refuses names from anyone else and in any other shape', async () => {
  const { ext } = setup();
  const good = { type: 'GBF_STASHES', lists: { weapons: [stash('weapon', 1)] }, session: null };
  for (const sender of [VIEWER_SENDER, { ...GAME_SENDER, id: 'other' }, { ...GAME_SENDER, tab: null }]) {
    assert.equal((await ext.send(good, sender)).ok, false);
  }
  for (const msg of [
    { ...good, lists: undefined }, { ...good, lists: [] }, { ...good, lists: {} }, { ...good, lists: { weapons: {} } },
    { ...good, lists: { characters: [] } }, { ...good, lists: { weapons: [], summons: 'x' } },
    { ...good, items: [] }, { ...good, lists: { weapons: Array(101).fill(stash('weapon', 1)) } },
  ]) assert.equal((await ext.send(msg, GAME_SENDER)).ok, false, JSON.stringify(msg).slice(0, 120));
  assert.equal(ext.data.stashes, undefined);
  assert.equal((await ext.send(good, GAME_SENDER)).ok, true);
  assert.deepEqual(Object.keys(ext.data.stashes.weapons['4000001']).sort(), ['count', 'name', 'no']);
});

test('names are not roster data: a failed save of the roster stays on show, and one of the names is not reported', async () => {
  const failure = { message: 'disk full', at: 5 };
  const { ext, page } = setup({ last_error: failure, last_updated: 5 });
  await page.browse(SCREEN, screen([stash('weapon', 1)]));
  assert.ok(ext.data.stashes.weapons['4000001']);
  assert.deepEqual([ext.data.last_error, ext.data.last_updated], [failure, 5]);

  ext.storage.failNextSet = 'quota exceeded';
  await page.browse(SCREEN, screen([stash('weapon', 2)]));
  assert.deepEqual(Object.keys(ext.data.stashes.weapons), ['4000001']);
  assert.deepEqual(ext.data.last_error, failure);
  await browseStash(page, 'weapon', '4000001', ['a']);
  assert.equal(ext.data.weapons.length, 1, 'later saves work');
});

test('Clear removes the names; an import leaves them and adds none', async () => {
  const { ext, page } = setup();
  await page.browse(SCREEN, screen([stash('weapon', 1)]));
  const before = structuredClone(ext.data.stashes);
  const item = { instance_id: '1', master_id: '1', place: 'stash:4000002' };
  await ext.send({ type: 'GBF_IMPORT', data: { type: 'gbf_roster', weapons: [item], stashes: { weapons: { 1: {} } } } }, VIEWER_SENDER);
  assert.equal(ext.data.weapons.length, 1);
  assert.deepEqual(ext.data.stashes, before);

  await ext.send({ type: 'GBF_CLEAR' }, VIEWER_SENDER);
  assert.deepEqual(ext.data.stashes, {});
});
