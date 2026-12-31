'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openViewer } = require('./dom');

const fire = { id: '1', name: 'Ember Edge', element: 'Fire' };
const data = () => ({
  weapons: [
    { instance_id: 'a', master_id: '1', element: '', evolution: 5, level: 99 },
    { instance_id: 'b', master_id: '1', element: '', evolution: 4, level: 40 },
    { instance_id: 'c', master_id: '2', element: 'water', evolution: 3, level: 1 },
  ],
  db_cache_weapons: { data: [fire, { id: '2', name: 'Tide Lance' }], synced_at: 1 },
  db_cache_characters: { data: [{ id: '7', name: 'Nyx' }] },
  db_cache_summons: { data: [{ id: '9', name: 'Stag' }] },
});

const open = async (roster = data(), options) => {
  const ui = await openViewer(roster, options);
  ui.click('[data-tab="weapons"]');
  return ui;
};
const levels = ui => ui.cards().map(c => c.querySelector('.card-level').textContent);
const isOpen = ui => ui.get('detail-panel').classList.contains('open');
const row = (ui, label) => ui.get('detail-body').querySelectorAll('.detail-row')
  .find(r => r.querySelector('.label').textContent === label)?.querySelector('.value').textContent;
// a click a keyboard makes on a button carries no click count
const press = node => node.dispatch('click', { detail: 0 });
const focused = ui => ui.document.activeElement;

test('an element the page does not know passes every element filter and shows no gem', async () => {
  const roster = data();
  roster.weapons = [
    { instance_id: 'u', master_id: '2', element: 'plasma', level: 1, evolution: 0, rarity: '99' },
    { instance_id: 'v', master_id: '1', element: 'plasma', level: 2, evolution: 0 },
    { instance_id: 'w', master_id: '2', element: ' Water ', level: 3, evolution: 0 },
  ];
  const ui = await open(roster);
  const shown = () => levels(ui).sort();

  ui.click('[data-el="water"]');
  assert.deepEqual(shown(), ['Lv 1', 'Lv 3']);
  // the database knows the second one
  ui.click('[data-el="fire"]');
  assert.deepEqual(shown(), ['Lv 1', 'Lv 2']);

  ui.click('[data-el="all"]');
  const card = level => ui.cards().find(c => c.querySelector('.card-level').textContent === `Lv ${level}`);
  assert.equal(card(1).className, 'card ');
  assert.equal(card(2).classList.contains('fire'), true);
  assert.equal(card(3).classList.contains('water'), true);
  card(1).querySelector('.card-img').onerror();
  assert.equal(card(1).querySelector('.gem'), null);
  card(1).click();
  assert.equal(ui.find('.detail-element').querySelector('.gem'), null);
});

test('the open detail panel shows the item as it is now, and closes when it is gone', async () => {
  const ui = await open();
  ui.cards()[0].click();
  const link = ui.find('.wiki-link');
  link.focus();
  ui.get('detail-scroll').scrollTop = 50;

  const roster = data().weapons;
  Object.assign(roster[0], { level: 100, place: 'stash:1' });
  ui.change({ weapons: roster });
  assert.equal(row(ui, 'Level'), '100');
  assert.equal(row(ui, 'Location'), 'Stash');
  assert.equal(ui.get('detail-scroll').scrollTop, 50);
  assert.equal(focused(ui), ui.find('.wiki-link'), 'the refresh lost the focus');

  // hidden by a filter, the item still exists
  ui.click('[data-el="water"]');
  assert.equal(isOpen(ui), true);
  ui.click('[data-el="all"]');

  ui.change({ weapons: roster.slice(1) });
  assert.equal(isOpen(ui), false);
  assert.equal(ui.get('app').classList.contains('detail-open'), false);
});

test('a changed database gives items its element and name, here and in other viewer pages', async () => {
  const water = [{ id: '1', name: 'Tide Edge', element: 'Water' }, { id: '2', name: 'Tide Lance' }];
  const shown = ui => ui.cards().map(c => c.querySelector('.card-name').textContent);

  // another page synced: only the storage change arrives
  const other = await open();
  other.cards()[0].click();
  other.change({ db_cache_weapons: { data: water, synced_at: 2 } });
  assert.equal(shown(other)[0], 'Tide Edge');
  assert.equal(other.find('.detail-name').textContent, 'Tide Edge');
  assert.equal(row(other, 'Element'), 'water');
  other.click('[data-el="water"]');
  assert.equal(shown(other).filter(n => n === 'Tide Edge').length, 2);
  assert.equal(other.get('live-badge').classList.contains('active'), false);

  // this page synced
  const ui = await open(data(), { reply: () => ({ ok: true, data: water }) });
  ui.click('#sync-btn-weapons');
  await ui.settle();
  ui.click('[data-el="water"]');
  assert.equal(shown(ui).filter(n => n === 'Tide Edge').length, 2);
  assert.equal(ui.writes.some(w => 'weapons' in w), false, 'the viewer wrote the roster');

  // the export carries the element as before
  ui.click('#export-btn');
  await ui.settle();
  assert.deepEqual(ui.downloads.at(-1).weapons.map(w => w.element), ['water', 'water', 'water']);
});

test('cards are buttons: named, opened from the keyboard, and keeping the focus', async () => {
  const ui = await open();
  const [first, second] = ui.cards();
  assert.equal(first.tagName, 'BUTTON');
  assert.equal(first.getAttribute('type'), 'button');
  assert.equal(first.getAttribute('aria-label'), 'Ember Edge, fire, level 99, 5 stars');
  assert.equal(second.getAttribute('aria-label'), 'Ember Edge, fire, level 40, 4 stars');

  second.focus();
  press(second);
  assert.equal(focused(ui), ui.get('detail-close'));
  ui.key('Escape');
  assert.equal(focused(ui), ui.cards()[1]);

  press(ui.cards()[1]);
  ui.get('detail-close').click();
  assert.equal(focused(ui), ui.cards()[1]);

  // a mouse click leaves the focus on the card
  ui.cards()[0].focus();
  ui.cards()[0].dispatch('click', { detail: 1 });
  assert.equal(focused(ui), ui.cards()[0]);

  // Escape in another control does not pull the focus away
  ui.get('search').focus();
  ui.key('Escape');
  assert.equal(focused(ui), ui.get('search'));

  // a redraw keeps the focus on the same item, wherever it now stands
  ui.cards()[1].focus();
  const roster = data().weapons;
  roster[1].evolution = 6;
  ui.change({ weapons: roster });
  assert.deepEqual(levels(ui), ['Lv 40', 'Lv 99', 'Lv 1']);
  assert.equal(focused(ui), ui.cards()[0]);
  // and, once that item is gone, on the card that took its place
  ui.change({ weapons: [roster[0], roster[2]] });
  assert.equal(focused(ui), ui.cards()[0]);
});

// ── Tables with the same date ──────────────────────────────────────────────

const names = ui => ui.cards().map(c => c.querySelector('.card-name')?.textContent);
const edited = [{ id: '1', name: 'Ember Blade', element: 'Fire' }, { id: '2', name: 'Tide Lance' }];

test('a table with other contents is shown even if its date is the same', async () => {
  // in a viewer that is open beside the one that imports
  const other = await open();
  other.change({ db_cache_weapons: { data: edited, synced_at: 1 } });
  assert.deepEqual(names(other), ['Ember Blade', 'Ember Blade', 'Tide Lance']);

  // and in the one that imports
  const saved = data();
  const ui = await open(saved, { reply: () => {
    saved.db_cache_weapons = { data: edited, synced_at: 1 };
    return { ok: true, saved: ['weapons'], refused: [], skipped: 0 };
  } });
  const input = ui.get('import-input');
  input.files = [{ text: async () => JSON.stringify({ type: 'gbf_database', weapons: edited }) }];
  input.dispatch('change');
  await ui.settle();
  assert.deepEqual(names(ui), ['Ember Blade', 'Ember Blade', 'Tide Lance']);
});

test('the same table saved again redraws nothing, but its new date is shown', async () => {
  const ui = await open();
  const cards = ui.cards();
  const same = [{ element: 'Fire', name: 'Ember Edge', id: '1' }, { name: 'Tide Lance', id: '2' }];   // as storage gives it back
  const before = ui.get('sync-age-weapons').textContent;

  ui.change({ db_cache_weapons: { data: same, synced_at: Date.now() } });
  await ui.settle();

  ui.cards().forEach((card, i) => assert.equal(card, cards[i], 'the cards were drawn again'));
  assert.notEqual(ui.get('sync-age-weapons').textContent, before);
});

// ── The focus after a long scroll ──────────────────────────────────────────

test('closing the panel gives the focus to a card on screen and does not scroll', async () => {
  const weapons = Array.from({ length: 60 }, (_, i) => ({ instance_id: `w${i}`, master_id: '1', evolution: 0, level: 100 - i }));
  const window = { innerHeight: 800, scrollY: 0, moved: 0, scrollBy(_x, y) { this.scrollY += y; this.moved += Math.abs(y); } };
  const ui = await open({ ...data(), weapons }, { window });
  // one card a row, 180 high; the first one starts below the header
  ui.cards().forEach((card, i) => {
    card.getBoundingClientRect = () => ({ top: 130 + i * 200 - window.scrollY, bottom: 310 + i * 200 - window.scrollY });
  });
  ui.document.querySelector('header').getBoundingClientRect = () => ({ top: 0, bottom: 120 });
  const seen = () => ui.cards().indexOf(focused(ui));

  for (const close of [() => ui.key('Escape'), () => ui.get('detail-close').click()]) {
    for (const [opened, scrollY, expected] of [
      [0, 0, 0], [2, 100, 2],                     // still on screen
      [0, 6000, 30], [0, 6100, 31],               // far below; the card cut off at the top does not count
      [50, 0, 0], [50, 1000, 5],                  // far above
    ]) {
      window.scrollY = opened * 200;
      press(ui.cards()[opened]);
      Object.assign(window, { scrollY, moved: 0 });
      close();
      assert.equal(isOpen(ui), false);
      assert.equal(seen(), expected, `opened ${opened}, scrolled to ${scrollY}`);
      assert.equal(window.moved, 0);
    }
  }
});

test('a card behind the filter bar does not get the focus', async () => {
  const weapons = Array.from({ length: 60 }, (_, i) => ({ instance_id: `w${i}`, master_id: '1', evolution: 0, level: 100 - i }));
  const window = { innerHeight: 650, scrollY: 0, scrollBy() {} };
  const ui = await open({ ...data(), weapons }, { window });
  // compact cards, 116 high, one a row; the first one starts below the header
  ui.cards().forEach((card, i) => {
    card.getBoundingClientRect = () => ({ top: 88 + i * 126 - window.scrollY, bottom: 204 + i * 126 - window.scrollY });
  });
  const place = (element, bottom) => { element.getBoundingClientRect = () => ({ top: 0, bottom }); };
  place(ui.document.querySelector('header'), 56);

  for (const [bar, expected] of [
    [208, 21],   // the bar in three rows covers card 20, from 88 to 204
    [104, 20],   // in one row it does not
    [0, 20],     // the bar is not there while the sidebar shows
  ]) {
    place(ui.get('topbar'), bar);
    window.scrollY = 0;
    press(ui.cards()[0]);
    window.scrollY = 20 * 126;
    ui.key('Escape');
    assert.equal(ui.cards().indexOf(focused(ui)), expected, `the bar ends at ${bar}`);
  }
});

// ── Unfinished scans ───────────────────────────────────────────────────────

test('an unfinished scan of an earlier version asks for page 1, finished ones keep their time', async () => {
  const now = Date.now() - 1000;
  const status = async scan => {
    const ui = await open({ ...data(), last_full_sync_weapons: now, totals: { weapons: { inventory: 41, 'stash:7': 1 } }, scans: {
      'weapons/inventory': { start: now, last: 3, count: 41, sort: 's', completed_at: 0, ...scan },
      'weapons/stash:7': { start: now, last: 1, count: 1, sort: 's', pages: [1], ids: [], completed_at: now },
    } });
    assert.match(ui.get('last-full-sync').textContent, /^Last full sync: ./);
    return `${ui.get('scan-running').textContent} | ${ui.get('scan-details').children[0].textContent}`;
  };
  const ids = Array.from({ length: 20 }, (_, i) => `w${i}`);

  assert.match(await status({ pages: [1], ids }), /^ \| Inventory: Open page 1/);
  assert.match(await status({ pages: [1, 2, 3], ids }), /^ \| Inventory: Open page 1/);
  assert.match(await status({ pages: [1], ids, start: 1 }), /Open page 1/);
  assert.match(await status({ pages: [1], ids, completed_at: now }), /All captured/);
  // the ones this version keeps
  const page = { at: now, ids };
  assert.match(await status({ pages: [1, 3], seen: { 1: page, 3: page } }), /^Inventory: 2 of 3 pages \| Inventory: 2 of 3 pages — scroll/);
  assert.match(await status({ pages: [1], seen: { 1: page }, start: 1 }), /expired — open page 1/);
  assert.match(await status({ pages: [1], seen: { 1: { at: now, ids: [] } }, last: 1, count: 0 }), /Inventory: Open page 1/);
});
