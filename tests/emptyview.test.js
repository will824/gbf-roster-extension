// The viewer before the first item is captured.

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openViewer } = require('./dom');

const table = rows => ({ data: rows, synced_at: 1 });
const STASHES = {
  weapons: { 41: { no: 1, name: 'My swords', count: 2 }, 42: { no: 2, name: 'Weapon Stash', count: 30 }, 43: { no: 3, name: 'Nothing', count: 0 } },
  summons: { 51: { no: 1, name: 'Summon Stash', count: 1 } },
};
const open = (more = {}) => openViewer({
  db_cache_weapons: table([{ id: '1', name: 'Ember Edge' }]),
  db_cache_characters: table([{ id: '7', name: 'Nyx' }]),
  db_cache_summons: table([{ id: '1', name: 'Stag' }]),
  ...more,
});
const sword = { instance_id: 'a', master_id: '1', level: 1, evolution: 0, place: 'inventory' };

// what a player can read: nothing inside a hidden element
function visible(node) {
  if (typeof node === 'string') return node;
  if (node.classList.contains('hidden') || node.style.display === 'none') return '';
  return node.childNodes.map(visible).join('');
}
const main = ui => visible(ui.find('main')).replace(/\s+/g, ' ').trim();
const line = ui => {
  const header = ui.find('.section-header');
  for (let node = header; node; node = node.parentNode) if (node.style?.display === 'none') return '';
  return visible(header).replace(/\s+/g, ' ').trim();
};
const rows = ui => ui.get('scan-details').children.map(row => row.textContent);
const tab  = (ui, name) => ui.click(`[data-tab="${name}"]`);
const PROMISE = /appear here automatically/;
const PAUSED  = /Sync is paused: nothing from the game is being saved/;

test('known stashes are mentioned before the first item is captured, for each tab', async () => {
  const ui = await open({ stashes: structuredClone(STASHES) });
  assert.equal(line(ui), '');
  assert.match(main(ui), /No roster data yet/);

  tab(ui, 'weapons');
  assert.match(line(ui), /^Weapons.*Not fully scanned yet: 2 stashes$/);
  assert.match(main(ui), /No roster data yet.*appear here automatically/);
  assert.doesNotMatch(main(ui), /No items match/);
  ui.get('scan-summary').click();
  assert.equal(visible(ui.get('scan-details')), rows(ui).join(''));
  assert.deepEqual(rows(ui), ['Stash 1 · My swords: 2 items, not opened yet', 'Stash 2: 30 items, not opened yet']);
  tab(ui, 'summons');
  assert.match(line(ui), /^Summons.*Not fully scanned yet: Stash 1/);

  // names that arrive while the viewer is open
  const late = await open();
  tab(late, 'weapons');
  assert.equal(line(late), '');
  late.change({ stashes: structuredClone(STASHES) });
  assert.match(line(late), /Not fully scanned yet: 2 stashes$/);
  // the first item: the same line goes on above the cards
  late.change({ weapons: [sword] });
  assert.match(line(late), /Not fully scanned yet: Inventory, 2 stashes$/);
  assert.doesNotMatch(main(late), /No roster data yet/);
  assert.equal(late.cards().length, 1);

  // an empty tab of a roster that has items keeps its title, whichever tab has them
  tab(late, 'characters');
  assert.match(line(late), /^Characters0 shown/);
  tab(late, 'summons');
  late.change({ weapons: [], characters: [{ instance_id: 'c', master_id: '7', level: 1, evolution: 0 }] });
  assert.match(main(late), /^Summons0 shown.*No items match/);
  late.change({ weapons: [sword], characters: [] });
  tab(late, 'weapons');

  // Clear: first of the items, then of the stashes alone
  late.change({ weapons: [], stashes: {} });
  assert.deepEqual([line(late), PROMISE.test(main(late))], ['', true]);
  ui.change({ stashes: {} });
  assert.deepEqual([line(ui), PROMISE.test(main(ui))], ['', true]);
});

test('while paused an empty roster promises no capture, and says that an import still works', async () => {
  const ui = await open({ sync_enabled: false });
  assert.match(main(ui), PAUSED);
  assert.match(main(ui), /resume/);
  assert.match(main(ui), /import a previously exported JSON file/);
  assert.doesNotMatch(main(ui), PROMISE);
  assert.equal(line(ui), '');

  // the button changes it at once, and so does another viewer
  ui.click('#sync-toggle-btn');
  assert.match(main(ui), PROMISE);
  assert.match(main(ui), /import a previously exported JSON file/);
  assert.doesNotMatch(main(ui), /paused/i);
  ui.change({ sync_enabled: false });
  assert.match(main(ui), PAUSED);
  assert.doesNotMatch(main(ui), PROMISE);

  // with known stashes: the same line and details as above a filled list
  tab(ui, 'weapons');
  ui.change({ stashes: structuredClone(STASHES) });
  assert.match(line(ui), /Paused: nothing is being saved$/);
  ui.get('scan-summary').click();
  assert.deepEqual(rows(ui), ['Stash 1 · My swords: 2 items, not opened yet', 'Stash 2: 30 items, not opened yet']);

  // imported while paused, then cleared
  ui.change({ weapons: [sword] });
  assert.doesNotMatch(main(ui), /No roster data yet|Sync is paused/);
  ui.change({ weapons: [], stashes: {} });
  assert.match(main(ui), PAUSED);
  assert.equal(line(ui), '');
});

test('until the saved state is read, the page says nothing about the roster or the capture', async () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../viewer/viewer.html'), 'utf8');
  assert.match(html, /id="empty-state"[^>]*style="display:none"/);
  assert.match(html, /class="section-header hidden" id="section-header"/);
});
