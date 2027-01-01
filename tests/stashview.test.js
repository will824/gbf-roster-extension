// Stash numbers and names in the viewer: labels, the detail panel and the filter.

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openViewer } = require('./dom');

const table = rows => ({ data: rows, synced_at: 1 });
const item = (id, stash) => ({ instance_id: id, master_id: '1', level: 1, evolution: 0, ...(stash && { place: `stash:${stash}` }) });
const HTML = '<img src=x onerror=alert(1)>';
const NAMES = {
  weapons: {
    4000006: { no: 1, name: 'Weapon Stash', count: 9 },
    4000002: { no: 3, name: 'My swords', count: 5 },
    4000001: { no: 10, name: HTML, count: 5 },
    4000008: { no: 4, name: 'Empty one', count: 0 },
  },
  summons: { 5000001: { no: 2, name: 'Weapon Stash', count: 1 }, 5000002: { no: 5, name: 'SUMMON STASH', count: 1 } },
};
const data = () => ({
  weapons: [
    item('bag'), item('a', '4000001'), item('b', '4000002'), item('c', '4000006'), item('d', '4000002'),
    item('x', '3000001'), item('y', '3000002'), { ...item('crate:1'), place: 'crate:list' },
  ],
  summons: [item('s0'), item('s1', '5000001'), item('s2', '5000002')],
  stashes: structuredClone(NAMES),
  db_cache_weapons: table([{ id: '1', name: 'Ember Edge' }]),
  db_cache_characters: table([{ id: '7', name: 'Nyx' }]),
  db_cache_summons: table([{ id: '1', name: 'Stag' }]),
});
const open = async (roster = data(), options) => {
  const ui = await openViewer(roster, options);
  ui.click('[data-tab="weapons"]');
  return ui;
};
const everything = ui => [ui.document.body, ...ui.document.body.descendants()]
  .flatMap(n => [...n.attributes.values(), n.title, ...n.childNodes.filter(c => typeof c === 'string')]).join('\n');
const tags  = ui => ui.cards().map(c => c.querySelector('.tag')?.textContent ?? '');
const pills = ui => ui.get('stash-filters').children;
const names = ui => pills(ui).map(p => p.textContent);
const pill  = (ui, label) => pills(ui).find(p => p.textContent === label);
const on    = ui => pills(ui).filter(p => p.getAttribute('aria-pressed') === 'true').map(p => p.textContent);
const count = ui => ui.cards().length;
const row = (ui, label) => ui.get('detail-body').querySelectorAll('.detail-row')
  .find(r => r.querySelector('.label').textContent === label)?.querySelector('.value').textContent;
const cardOf = (ui, tag) => ui.cards()[tags(ui).indexOf(tag)];

test('a card has the number of its stash, and the internal ID is nowhere', async () => {
  const roster = data();
  roster.scans = Object.fromEntries(['3000001', '3000002', '4000001', '4000002'].map(id =>
    [`weapons/stash:${id}`, { start: Date.now(), last: 2, count: 21, sort: 's', pages: [1], completed_at: 0 }]));
  roster.totals = { weapons: { 'stash:3000001': 0, 'stash:4000002': 1 } };
  const ui = await open(roster);
  assert.deepEqual(tags(ui).sort(), ['', 'Crate', 'Stash', 'Stash', 'Stash 1', 'Stash 10', 'Stash 3', 'Stash 3']);
  assert.match(cardOf(ui, 'Stash 3').getAttribute('aria-label'), /, stash 3$/);
  assert.match(cardOf(ui, 'Stash').getAttribute('aria-label'), /, stash$/);

  ui.click('[data-place="stash"]');
  for (const card of ui.cards()) {
    card.click();
    // the pills carry the place as data, which nobody sees
    pills(ui).forEach(p => { p.dataset.stash = ''; });
    assert.doesNotMatch(everything(ui), /3000001|3000002|400000\d/);
  }
});

test('the detail panel has the number and the name, or how to get them', async () => {
  const ui = await open();
  const location = tag => { cardOf(ui, tag).click(); return [row(ui, 'Location'), ui.find('.detail-hint')?.textContent]; };
  assert.deepEqual(location('Stash 3'), ['Stash 3 · My swords', undefined]);
  assert.deepEqual(location('Stash 1'), ['Stash 1', undefined], 'the default name says nothing');
  assert.deepEqual(location('Stash 10'), [`Stash 10 · ${HTML}`, undefined]);
  assert.equal(ui.get('detail-body').querySelector('img'), null);
  const [place, hint] = location('Stash');
  assert.equal(place, 'Stash');
  assert.match(hint, /Open the stash screen in the game once/);
  assert.equal(row(ui, 'Stash'), undefined);

  // the default name of the other category is a name somebody chose
  ui.click('[data-tab="summons"]');
  assert.deepEqual(location('Stash 2'), ['Stash 2 · Weapon Stash', undefined]);
  assert.deepEqual(location('Stash 5'), ['Stash 5', undefined]);
});

test('Stash shows one pill per stash with items, by number, and unknown ones share the last', async () => {
  const ui = await open();
  assert.deepEqual(names(ui), []);
  assert.equal(ui.get('stash-filters').classList.contains('hidden'), true);

  ui.click('[data-place="stash"]');
  assert.deepEqual(names(ui), ['1', '3 · My swords', `10 · ${HTML}`, 'Other']);
  assert.equal(ui.get('stash-filters').classList.contains('hidden'), false);
  assert.equal(ui.get('stash-filters').querySelector('img'), null);
  assert.equal(pill(ui, '3 · My swords').title, 'Stash 3 · My swords');
  assert.equal(count(ui), 6, 'none chosen means all');

  pill(ui, '3 · My swords').click();
  assert.deepEqual(tags(ui), ['Stash 3', 'Stash 3']);
  pill(ui, 'Other').click();
  assert.deepEqual(tags(ui).sort(), ['Stash', 'Stash', 'Stash 3', 'Stash 3']);
  assert.deepEqual(on(ui), ['3 · My swords', 'Other']);
  // together with another place
  ui.click('[data-place="crate"]');
  assert.deepEqual(tags(ui).sort(), ['Crate', 'Stash', 'Stash', 'Stash 3', 'Stash 3']);
  pill(ui, 'Other').click();
  assert.deepEqual(tags(ui).sort(), ['Crate', 'Stash 3', 'Stash 3']);
  ui.click('[data-place="crate"]');
  pill(ui, '3 · My swords').click();
  assert.equal(count(ui), 6);
});

test('without a known number there is nothing to choose, so there are no pills', async () => {
  const roster = data();
  delete roster.stashes;
  const ui = await open(roster);
  ui.click('[data-place="stash"]');
  assert.deepEqual(names(ui), []);
  assert.equal(count(ui), 6);
});

test('a choice of stashes ends with Stash, the tab, or the items of the stash', async () => {
  const ui = await open();
  const choose = () => {
    if (ui.find('[data-place="stash"]').getAttribute('aria-pressed') !== 'true') ui.click('[data-place="stash"]');
    pill(ui, '3 · My swords').click();
    assert.equal(count(ui), 2);
  };
  choose();
  ui.click('[data-place="stash"]');
  assert.deepEqual([names(ui), count(ui)], [[], 8]);
  ui.click('[data-place="stash"]');
  assert.deepEqual([on(ui), count(ui)], [[], 6]);

  choose();
  ui.click('[data-tab="summons"]');
  assert.deepEqual([names(ui), count(ui)], [[], 3]);
  ui.click('[data-tab="weapons"]');
  assert.equal(count(ui), 8);
  ui.click('[data-place="stash"]');
  assert.deepEqual(on(ui), []);

  choose();
  pill(ui, '1').click();
  ui.change({ weapons: data().weapons.filter(i => i.place !== 'stash:4000002') });
  assert.deepEqual([names(ui), on(ui), count(ui)], [['1', `10 · ${HTML}`, 'Other'], ['1'], 1]);
  ui.change({ weapons: data().weapons.filter(i => !i.place?.startsWith('stash:')) });
  assert.deepEqual([names(ui), count(ui)], [[], 2]);
  ui.change({ weapons: data().weapons });
  assert.deepEqual([names(ui), count(ui)], [[], 8]);
});

test('a new name shows in an open viewer, keeping the choice and the focus', async () => {
  const ui = await open();
  cardOf(ui, 'Stash 3').click();
  ui.click('[data-place="stash"]');
  pill(ui, '3 · My swords').click();
  pill(ui, '3 · My swords').focus();

  const renamed = structuredClone(NAMES);
  renamed.weapons['4000002'].name = 'Rusty';
  renamed.weapons['3000001'] = { no: 2, name: 'Weapon Stash', count: 1 };
  ui.change({ stashes: renamed });
  assert.deepEqual(names(ui), ['1', '2', '3 · Rusty', `10 · ${HTML}`, 'Other']);
  assert.deepEqual(on(ui), ['3 · Rusty']);
  assert.equal(ui.document.activeElement, pill(ui, '3 · Rusty'));
  assert.equal(count(ui), 2);
  assert.equal(row(ui, 'Location'), 'Stash 3 · Rusty');
  assert.equal(ui.get('live-badge').classList.contains('active'), false, 'no item changed');
});

test('the pills move to the top bar, which names the chosen stashes', async () => {
  const ui = await open();
  ui.click('[data-place="stash"]');
  pill(ui, `10 · ${HTML}`).click();
  pill(ui, '3 · My swords').click();
  pill(ui, 'Other').click();
  ui.click('#sidebar-btn');
  assert.equal(ui.get('stash-filters').parentNode.id, 'bar-stashes');
  assert.equal(ui.get('filtered-line').textContent, 'Filtered by: Stash 3, 10, other');
  assert.equal(ui.get('sidebar-btn-label').textContent, 'Filters (1)');
  pill(ui, 'Other').click();
  assert.equal(ui.get('filtered-line').textContent, 'Filtered by: Stash 3, 10');
  assert.equal(count(ui), 3);
  ui.click('#sidebar-btn');
  assert.equal(ui.get('stash-filters').parentNode.id, 'home-stashes');
  assert.deepEqual(on(ui), ['3 · My swords', `10 · ${HTML}`]);
});

test('names stay out of the exported file', async () => {
  const ui = await open();
  ui.click('#export-btn');
  await ui.settle();
  assert.deepEqual(Object.keys(ui.downloads[0]), ['type', 'exported_at', 'characters', 'weapons', 'summons']);
  assert.doesNotMatch(JSON.stringify(ui.downloads[0]), /My swords/);
});

const places = ui => ui.get('place-filters').classList.contains('hidden') ? null
  : ui.get('place-filters').querySelectorAll('[data-place]').filter(p => !p.classList.contains('hidden')).map(p => p.dataset.place);
const stashed = () => data().weapons.filter(i => i.place?.startsWith('stash:'));

test('a tab with items in stashes only offers Stash, if there are stashes to choose from', async () => {
  const ui = await open({ ...data(), weapons: stashed() });
  assert.deepEqual([places(ui), names(ui), count(ui)], [['stash'], [], 6]);
  ui.click('[data-place="stash"]');
  assert.deepEqual(names(ui), ['1', '3 · My swords', `10 · ${HTML}`, 'Other']);
  pill(ui, '3 · My swords').click();
  assert.deepEqual(tags(ui), ['Stash 3', 'Stash 3']);

  // one numbered stash and Other are two
  ui.change({ weapons: [item('b', '4000002'), item('x', '3000001')] });
  assert.deepEqual([places(ui), names(ui), on(ui), count(ui)], [['stash'], ['3 · My swords', 'Other'], ['3 · My swords'], 1]);
  // one alone is no choice, and neither are stashes without a number
  ui.change({ weapons: [item('b', '4000002'), item('d', '4000002')] });
  assert.deepEqual([places(ui), names(ui), count(ui)], [null, [], 2]);
  ui.change({ weapons: [item('x', '3000001'), item('y', '3000002')] });
  assert.deepEqual([places(ui), names(ui), count(ui)], [null, [], 2]);
  ui.change({ weapons: [] });
  assert.equal(places(ui), null);
  // an item that is in no stash is not one of Other
  ui.change({ weapons: [item('bag'), item('b', '4000002'), item('c', '4000006')] });
  ui.click('[data-place="stash"]');
  assert.deepEqual([places(ui), names(ui)], [['inventory', 'stash'], ['1', '3 · My swords']]);
  // one place that is not the stash
  ui.change({ weapons: [item('bag'), item('bag2')] });
  assert.equal(places(ui), null);
});

test('a choice of stashes stays when the last item elsewhere goes, in the sidebar and in the top bar', async () => {
  for (const hidden of [false, true]) {
    const ui = await open();
    ui.click('[data-place="stash"]');
    ui.click('[data-place="inventory"]');
    pill(ui, '3 · My swords').click();
    if (hidden) ui.click('#sidebar-btn');
    assert.equal(count(ui), 3);
    ui.change({ weapons: stashed() });
    assert.deepEqual([places(ui), on(ui), count(ui)], [['stash'], ['3 · My swords'], 2]);
    assert.equal(ui.find('[data-place="stash"]').getAttribute('aria-pressed'), 'true');
    assert.equal(ui.find('[data-place="inventory"]').getAttribute('aria-pressed'), 'false');
    assert.equal(ui.get('stash-filters').parentNode.id, hidden ? 'bar-stashes' : 'home-stashes');
    assert.equal(ui.get('filtered-line').textContent, 'Filtered by: Stash 3');
    pill(ui, '1').click();
    assert.equal(count(ui), 3);
  }
});
