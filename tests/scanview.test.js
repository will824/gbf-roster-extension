// What the viewer says about the scans, above the cards and in the details.

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openViewer } = require('./dom');

const table = rows => ({ data: rows, synced_at: 1 });
const items = (place, n) => Array.from({ length: n }, (_, i) => ({ instance_id: `${place}/${i}`, master_id: '1', place, level: 1, evolution: 0 }));
const NOW = Date.now();
const done = { start: NOW, last: 1, count: 1, sort: 's', pages: [1], seen: {}, completed_at: NOW };
const running = (pages, last, at = NOW, start = NOW) => ({
  start, last, count: last * 20, sort: 's', completed_at: 0,
  pages: Array.from({ length: pages }, (_, i) => i + 1),
  seen: Object.fromEntries(Array.from({ length: pages }, (_, i) => [i + 1, { at, ids: [`${i}`] }])),
});
const NAMES = { weapons: {
  41: { no: 1, name: 'My swords', count: 2 }, 42: { no: 2, name: 'Weapon Stash', count: 2 }, 43: { no: 3, name: '<b>Axes</b>', count: 2 },
  44: { no: 4, name: 'Rusty', count: 285 }, 45: { no: 5, name: 'Nothing', count: 0 }, 46: { no: 6, name: 'One', count: 1 },
} };
const data = (more = {}) => ({
  weapons: [items('inventory', 3), items('crate:list', 1), items('stash:42', 2), items('stash:41', 2), items('stash:43', 2)].flat(),
  stashes: structuredClone(NAMES),
  db_cache_weapons: table([{ id: '1', name: 'Ember Edge' }]),
  db_cache_characters: table([{ id: '7', name: 'Nyx' }]),
  db_cache_summons: table([{ id: '1', name: 'Stag' }]),
  ...more,
});
const of = scans => Object.fromEntries(Object.entries(scans).map(([place, scan]) => [`weapons/${place}`, scan]));
const open = async (roster = data(), options) => {
  const ui = await openViewer(roster, options);
  ui.click('[data-tab="weapons"]');
  return ui;
};
const shown = (ui, id) => ui.get(id).classList.contains('hidden') ? null : ui.get(id).textContent;
const line  = ui => shown(ui, 'scan-summary');
const rows  = ui => ui.get('scan-details').children.map(row => row.textContent);
const isOpen = ui => [ui.get('scan-summary').getAttribute('aria-expanded'), ui.get('scan-details').classList.contains('hidden')].join() === 'true,false';
// everything above the cards
const above = ui => ['scan-warning', 'page-info', 'last-full-sync', 'scan-running', 'scan-summary', 'scan-filtered'].map(id => shown(ui, id)).filter(Boolean).join(' | ');

test('lists without a complete scan are one calm line, with a row for each in the details', async () => {
  const ui = await open();
  assert.equal(above(ui), 'Not fully scanned yet: Inventory, Crate, 5 stashes');
  assert.deepEqual(rows(ui), [
    'Inventory: Open page 1 and go through every page',
    'Crate: Open page 1 and go through every page',
    'Stash 1 · My swords: Open page 1 and go through every page',
    'Stash 2: Open page 1 and go through every page',
    'Stash 3 · <b>Axes</b>: Open page 1 and go through every page',
    'Stash 4 · Rusty: 285 items, not opened yet',
    'Stash 6 · One: 1 item, not opened yet',
  ]);
  assert.equal(ui.get('scan-details').querySelectorAll('b').length, 7, 'a name became an element');
  assert.doesNotMatch(above(ui) + rows(ui).join(), /⚠/);
});

test('the line opens and closes the details; Escape and a click elsewhere close them', async () => {
  const ui = await open();
  const button = ui.get('scan-summary');
  assert.equal(button.tagName, 'BUTTON');
  assert.equal(button.getAttribute('aria-controls'), 'scan-details');
  assert.equal(isOpen(ui), false);
  button.click();
  assert.equal(isOpen(ui), true);
  ui.get('scan-details').children[0].click();
  assert.equal(isOpen(ui), true);
  button.click();
  assert.equal(isOpen(ui), false);

  // Escape closes the details before the panel of the item
  ui.cards()[0].click();
  button.click();
  ui.key('Escape');
  assert.equal(isOpen(ui), false);
  assert.equal(ui.get('detail-panel').classList.contains('open'), true);
  ui.key('Escape');
  assert.equal(ui.get('detail-panel').classList.contains('open'), false);

  button.click();
  ui.cards()[0].click();
  assert.equal(isOpen(ui), false);

  // they stay open while they change, and go with their line
  button.click();
  ui.change({ scans: of({ inventory: done }) });
  assert.equal(isOpen(ui), true);
  assert.match(rows(ui)[0], /^Inventory: ✓ All captured/);
  ui.change({ weapons: [], stashes: {}, scans: {} });
  assert.equal(isOpen(ui), false);
});

test('a running scan shows its own progress, not in the summary', async () => {
  const ui = await open(data({ scans: of({ 'stash:41': running(3, 12) }) }));
  assert.equal(shown(ui, 'scan-running'), 'Stash 1 · My swords: 3 of 12 pages');
  assert.equal(line(ui), 'Not fully scanned yet: Inventory, Crate, 4 stashes');
  assert.equal(rows(ui)[2], 'Stash 1 · My swords: 3 of 12 pages — scroll to load remaining');

  // of several, the one that went on last
  ui.change({ scans: of({ 'stash:41': running(3, 12), inventory: running(2, 5, NOW + 5), 'crate:list': running(1, 2, NOW - 5) }) });
  assert.equal(shown(ui, 'scan-running'), 'Inventory: 2 of 5 pages (+2 more)');
  assert.equal(line(ui), 'Not fully scanned yet: 4 stashes');
  assert.doesNotMatch(above(ui), /⚠/);

  // only running ones: the button leads to the others
  const two = { weapons: [...items('inventory', 3), ...items('stash:41', 1)], stashes: { weapons: { 41: NAMES.weapons[41] } } };
  ui.change({ ...two, scans: of({ inventory: running(2, 5), 'stash:41': running(1, 5) }) });
  assert.equal(line(ui), 'All scans');
  ui.change({ weapons: items('inventory', 3), stashes: {}, scans: of({ inventory: running(2, 5) }) });
  assert.equal(line(ui), null);
  assert.equal(shown(ui, 'scan-running'), 'Inventory: 2 of 5 pages');
});

test('complete places do not fill the screen: the inventory keeps its message, the others are in the details', async () => {
  const all = of({ inventory: done, 'crate:list': done, 'stash:41': done, 'stash:42': done, 'stash:43': done });
  const ui = await open(data({ scans: all, last_full_sync_weapons: NOW }));
  assert.equal(shown(ui, 'page-info'), '✓ All captured — scroll again for new items');
  assert.match(shown(ui, 'last-full-sync'), /^Last full sync: ./);
  assert.equal(line(ui), 'Not fully scanned yet: 2 stashes');
  assert.equal(rows(ui)[1], 'Crate: ✓ All captured — scroll again for new items');

  const rest = structuredClone(NAMES);
  delete rest.weapons[44];
  ui.change({ stashes: rest });
  assert.equal(line(ui), 'Not fully scanned yet: Stash 6');
  delete rest.weapons[46];
  ui.change({ stashes: rest });
  assert.equal(line(ui), 'Fully scanned: Crate, 3 stashes');

  // with the inventory alone there is nothing to open
  ui.change({ weapons: items('inventory', 3), stashes: {}, scans: of({ inventory: done }) });
  assert.equal(line(ui), null);
  assert.equal(shown(ui, 'page-info'), '✓ All captured — scroll again for new items');
});

test('while paused one line says so, and nothing asks for anything to be opened', async () => {
  const roster = data({
    sync_enabled: false, pagination_weapons: { filtered: true }, totals: { weapons: { 'stash:42': 1 } },
    scans: of({ inventory: done, 'crate:list': running(1, 2, NOW, 1), 'stash:41': running(1, 2) }),
  });
  roster.weapons.push(...items('stash:99', 1));
  const ui = await open(roster);
  assert.equal(line(ui), 'Paused: nothing is being saved');
  assert.equal(above(ui), '⚠ Stash 2: 1 saved item may no longer exist | ✓ All captured | Paused: nothing is being saved');
  assert.deepEqual(rows(ui), [
    'Inventory: ✓ All captured', 'Crate: Scan expired', 'Stash 1 · My swords: 1 of 2 pages',
    'Stash 2: Not fully scanned · ⚠ 1 saved item may no longer exist', 'Stash 3 · <b>Axes</b>: Not fully scanned',
    'Stash 4 · Rusty: 285 items, not opened yet', 'Stash 6 · One: 1 item, not opened yet', 'Stash: Not fully scanned',
  ]);
  ui.cards()[ui.cards().findIndex(c => c.querySelector('.tag')?.textContent === 'Stash')].click();
  assert.equal(ui.find('.detail-hint'), null);

  // the button changes all of it at once, before anything is stored
  ui.click('#sync-toggle-btn');
  assert.match(line(ui), /^Not fully scanned yet: Crate, 5 stashes$/);
  assert.match(rows(ui)[1], /open page 1/);
  assert.match(rows(ui).at(-1), /^Open the stash screen in the game once/);
  assert.match(ui.find('.detail-hint').textContent, /stash screen/);
  ui.click('#sync-toggle-btn');
  assert.equal(line(ui), 'Paused: nothing is being saved');

  // with nothing to say about the lists the line is only text
  ui.click('[data-tab="characters"]');
  assert.equal(above(ui), 'Paused: nothing is being saved');
  assert.equal(ui.get('scan-summary').disabled, true);
});

test('items that may be gone stay a warning; an expired scan and a filtered page are notes', async () => {
  const ui = await open(data({ totals: { weapons: { inventory: 1 } }, scans: of({ inventory: done }) }));
  assert.equal(shown(ui, 'scan-warning'), '⚠ 2 saved items may no longer exist - scan all pages to clean up');
  assert.equal(ui.get('scan-warning').classList.contains('warning'), true);
  ui.change({ totals: { weapons: { 'stash:41': 1 } } });
  assert.equal(shown(ui, 'scan-warning'), '⚠ Stash 1: 1 saved item may no longer exist - scan all pages to clean up');
  assert.match(rows(ui)[2], /^Stash 1 · My swords: .* · ⚠ 1 saved item may no longer exist/);
  ui.change({ totals: { weapons: { inventory: 1, 'stash:41': 0 } } });
  assert.equal(shown(ui, 'scan-warning'), '⚠ 4 saved items may no longer exist (2 lists) - scan all pages to clean up');

  ui.change({ totals: {}, scans: of({ inventory: running(1, 3, NOW, 1) }), pagination_weapons: { filtered: true } });
  assert.equal(shown(ui, 'scan-warning'), null);
  assert.equal(rows(ui)[0], 'Inventory: Scan expired — open page 1 to start again');
  assert.equal(shown(ui, 'scan-filtered'), 'The last page captured was filtered — it does not count towards a scan');
  assert.doesNotMatch(above(ui) + rows(ui).join(), /⚠/);
});

test('the count of the game is never held against the saved items', async () => {
  const names = structuredClone(NAMES);
  names.weapons[41].count = 0;
  names.weapons[42].count = 1;
  names.weapons[43].count = 999;
  const ui = await open(data({ stashes: names, scans: of({ 'stash:41': done, 'stash:42': done, 'stash:43': done }) }));
  assert.equal(shown(ui, 'scan-warning'), null);
  assert.deepEqual(rows(ui).slice(2, 5).map(text => /✓ All captured/.test(text)), [true, true, true]);
});

test('a stash whose own list was seen empty is not mentioned, whatever the older count of the stash screen says', async () => {
  const ui = await open(data({ totals: { weapons: { 'stash:44': 0 } } }));
  assert.equal(line(ui), 'Not fully scanned yet: Inventory, Crate, 4 stashes');
  assert.doesNotMatch(rows(ui).join(), /Rusty/);
  assert.equal(rows(ui).at(-1), 'Stash 6 · One: 1 item, not opened yet', 'no page of this one was seen');

  // the last item of a stash went to the inventory, then the empty stash was opened
  const one = { stashes: { weapons: { 41: NAMES.weapons[41] } }, scans: of({ inventory: done }) };
  ui.change({ ...one, weapons: [...items('inventory', 3), ...items('stash:41', 1)], totals: {} });
  assert.equal(line(ui), 'Not fully scanned yet: Stash 1');
  ui.change({ ...one, weapons: items('inventory', 4), totals: { weapons: { 'stash:41': 0 } } });
  assert.equal(line(ui), null);
  assert.equal(rows(ui).length, 1);

  // a stash without a known number, and one that has items again
  ui.change({ stashes: {}, totals: { weapons: { 'stash:99': 0 } } });
  assert.equal(line(ui), null);
  ui.change({ ...one, weapons: [...items('inventory', 3), ...items('stash:41', 1)], totals: { weapons: { 'stash:41': 0 } } });
  assert.equal(line(ui), 'Not fully scanned yet: Stash 1');
  assert.match(shown(ui, 'scan-warning'), /^⚠ Stash 1: 1 saved item /);
  ui.change({ weapons: items('inventory', 4), scans: of({ inventory: done, 'stash:41': running(1, 3) }) });
  assert.equal(shown(ui, 'scan-running'), 'Stash 1 · My swords: 1 of 3 pages');
});
