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
