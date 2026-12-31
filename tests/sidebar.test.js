'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openViewer } = require('./dom');

// The controls the top bar takes over from the sidebar, by slot
const MOVED = {
  toggle: 'sidebar-btn', tabs: 'tab-group', elements: 'element-filters',
  search: 'search-wrap', sort: 'sort-select', size: 'size-toggle',
};

const table = rows => ({ data: rows, synced_at: 1 });
function roster() {
  return {
    weapons: [
      { instance_id: 'a', master_id: '1', element: 'fire', evolution: 5, level: 200, is_used: true },
      { instance_id: 'b', master_id: '2', element: 'water', evolution: 4, level: 150, phase: 3, place: 'stash:1' },
      { instance_id: 'crate:c', master_id: '2', element: 'water', place: 'crate:list', number: 3 },
    ],
    characters: [
      { instance_id: 'n', master_id: '7', element: 'dark', evolution: 4, level: 80, phase: 2, has_npcaugment: true },
    ],
    db_cache_weapons: table([
      { id: '1', name: 'Ember <b>Edge</b>', series: 'Seraph', type: 'Sword', rarity: 'SSR' },
      { id: '2', name: 'Tide Lance', series: 'Omega', type: 'Spear', rarity: 'SR' },
    ]),
    db_cache_characters: table([{ id: '7', name: 'Nyx', type: 'Heal', race: ['Erune'], weapon: ['Staff'], rarity: 'SSR' }]),
    db_cache_summons: table([{ id: '9', name: 'Stag' }]),
  };
}

const open = async options => {
  const ui = await openViewer(roster(), options);
  ui.click('[data-tab="weapons"]');
  return ui;
};
const label = ui => ui.get('sidebar-btn-label').textContent;
const isHidden = (ui, id) => ui.get(id).classList.contains('hidden');
const slotsHold = (ui, side) => {
  for (const [slot, id] of Object.entries(MOVED)) assert.equal(ui.get(id).parentNode.id, `${side}-${slot}`, id);
};

test('the sidebar is open on a first visit; its button hides it and brings it back, keeping the focus', async () => {
  const ui = await open();
  const button = ui.get('sidebar-btn');
  assert.equal(isHidden(ui, 'sidebar'), false);
  assert.equal(isHidden(ui, 'topbar'), true);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  slotsHold(ui, 'home');

  button.focus();
  button.click();
  assert.equal(isHidden(ui, 'sidebar'), true);
  assert.equal(isHidden(ui, 'topbar'), false);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  slotsHold(ui, 'bar');
  assert.equal(ui.document.activeElement, button);

  button.click();
  assert.equal(isHidden(ui, 'sidebar'), false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  slotsHold(ui, 'home');
  assert.equal(ui.document.activeElement, button);
});

test('there is one of each control, so both layouts show the same state', async () => {
  const ui = await open();
  const ids = ui.document.body.descendants().map(n => n.id).filter(Boolean);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);

  ui.click('#sidebar-btn');
  ui.click('[data-el="water"]');
  ui.choose('sort-select', 'name');
  ui.click('#size-compact');
  ui.get('search').value = 'tide';
  ui.click('#sidebar-btn');

  assert.equal(ui.document.querySelectorAll('[data-el]').length, 7);
  assert.equal(ui.document.querySelectorAll('[data-tab]').length, 3);
  assert.equal(ui.find('[data-el="water"]').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('sort-select').value, 'name');
  assert.equal(ui.get('size-compact').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('size-full').getAttribute('aria-pressed'), 'false');
  assert.equal(ui.find('[data-tab="weapons"]').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('search').value, 'tide');
  assert.equal(ui.get('grid').classList.contains('compact'), true);
});

test('the sidebar choice is remembered on the next visit and can be changed back', async () => {
  const first = await open();
  first.click('#sidebar-btn');

  const second = await openViewer(roster(), { localStorage: first.localStorage });
  assert.equal(isHidden(second, 'sidebar'), true);
  assert.equal(second.get('sidebar-btn').getAttribute('aria-expanded'), 'false');
  slotsHold(second, 'bar');
  second.click('#sidebar-btn');

  const third = await openViewer(roster(), { localStorage: first.localStorage });
  assert.equal(isHidden(third, 'sidebar'), false);
});

test('hiding the sidebar redraws nothing, saves nothing to the roster storage and is not exported', async () => {
  const ui = await open();
  const card = ui.cards()[0];

  ui.click('#sidebar-btn');
  assert.equal(ui.cards()[0], card, 'the list was drawn again');
  assert.equal(ui.get('live-badge').classList.contains('active'), false);
  assert.deepEqual(ui.writes, []);

  ui.click('#export-btn');
  await ui.settle();
  assert.deepEqual(Object.keys(ui.downloads[0]), ['type', 'exported_at', 'characters', 'weapons', 'summons']);
});

test('a browser that refuses local storage still opens the viewer and hides the sidebar', async () => {
  const refuses = () => { throw new Error('no storage'); };
  const ui = await open({ localStorage: { getItem: refuses, setItem: refuses } });
  assert.equal(ui.cards().length, 3);
  ui.click('#sidebar-btn');
  assert.equal(isHidden(ui, 'sidebar'), true);
});

test('while the sidebar is hidden its button counts its filters and a line names them', async () => {
  const ui = await open();
  ui.click('#sidebar-btn');
  assert.equal(label(ui), 'Filters');
  assert.equal(isHidden(ui, 'filtered-line'), true);
  ui.click('#sidebar-btn');

  ui.click('[data-place="stash"]');
  ui.click('[data-place="crate"]');
  ui.choose('type-select', 'Spear');
  ui.choose('series-select', 'Omega');
  ui.choose('rarity-select', 'SR');
  // shown, the filters speak for themselves
  assert.equal(label(ui), 'Hide filters');
  assert.equal(isHidden(ui, 'filtered-line'), true);

  ui.click('#sidebar-btn');
  assert.equal(label(ui), 'Filters (5)');
  assert.equal(isHidden(ui, 'filtered-line'), false);
  assert.equal(ui.get('filtered-line').textContent, 'Filtered by: Spear · Omega · SR · Stash · Crate');

  // the element, the search and the sort stay in sight, so they are not counted
  ui.click('[data-el="water"]');
  ui.choose('sort-select', 'name');
  assert.equal(label(ui), 'Filters (5)');
});

test('stars, In Use and the character filters are counted too', async () => {
  const ui = await open();
  ui.choose('evo-select', '5');
  ui.click('[data-extra="used"]');
  ui.click('#sidebar-btn');
  assert.equal(ui.get('filtered-line').textContent, 'Filtered by: 5★ · In use');

  ui.click('[data-tab="characters"]');
  assert.equal(label(ui), 'Filters');
  assert.equal(isHidden(ui, 'filtered-line'), true);

  ui.click('#sidebar-btn');
  ui.choose('char-type-select', 'Heal');
  ui.choose('char-race-select', 'Erune');
  ui.choose('char-weapon-select', 'Staff');
  ui.click('[data-extra="ring"]');
  ui.click('#sidebar-btn');
  assert.equal(label(ui), 'Filters (4)');
  assert.equal(ui.get('filtered-line').textContent, 'Filtered by: Heal · Erune · Staff · Ring');
});

test('a filter that goes away with its items is no longer counted', async () => {
  const ui = await open();
  ui.choose('type-select', 'Sword');
  ui.click('[data-place="stash"]');
  ui.click('#sidebar-btn');
  assert.equal(label(ui), 'Filters (2)');

  ui.change({ weapons: [roster().weapons[2]] });
  assert.equal(label(ui), 'Filters');
  assert.equal(isHidden(ui, 'filtered-line'), true);
  assert.equal(ui.cards().length, 1);
});
