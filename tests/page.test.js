'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openViewer } = require('./dom');

const data = () => ({
  weapons: [
    { instance_id: 'a', master_id: '1', element: 'fire', evolution: 5, level: 200, phase: 3, is_used: true },
    { instance_id: 'b', master_id: '2', element: 'water', evolution: 4, level: 150, place: 'stash:1' },
    { instance_id: 'crate:c', master_id: '2', element: 'water', place: 'crate:list', number: 3 },
  ],
  characters: [{ instance_id: 'n', master_id: '7', element: 'dark', evolution: 4, level: 80, phase: 2 }],
  db_cache_weapons: { data: [{ id: '1', name: 'Ember <b>Edge</b>' }, { id: '2', name: 'Tide Lance' }] },
  db_cache_characters: { data: [{ id: '7', name: 'Nyx' }] },
  db_cache_summons: { data: [{ id: '9', name: 'Stag' }] },
});

const open = async () => {
  const ui = await openViewer(data());
  ui.click('[data-tab="weapons"]');
  return ui;
};
const card = (ui, name) => ui.cards().find(c => c.querySelector('.card-name').textContent === name);
const texts = (node, selector) => node.querySelectorAll(selector).map(n => n.textContent);
const cardGems = ui => ui.cards().flatMap(c => c.querySelectorAll('.gem'));
const isOpen = ui => ui.get('detail-panel').classList.contains('open');

test('cards label what is in use and where it is kept, and give a weapon phase once', async () => {
  const ui = await open();
  const [sword, stashed, gift] = ui.cards();

  assert.equal(sword.querySelector('.card-name').textContent, 'Ember <b>Edge</b>');
  assert.equal(sword.querySelector('.card-name').children.length, 0, 'the name was read as HTML');
  assert.deepEqual(texts(sword, '.tag'), ['In use']);
  assert.deepEqual(texts(sword, '.card-level'), ['Lv 200']);
  assert.deepEqual(texts(sword, '.badge'), ['P3']);
  assert.deepEqual(texts(stashed, '.tag'), ['Stash']);
  assert.deepEqual(texts(gift, '.tag'), ['Crate ×3']);
  assert.deepEqual(texts(gift, '.card-level'), ['No level yet']);
  assert.equal(gift.querySelector('.card-evo'), null);

  ui.click('[data-tab="characters"]');
  assert.deepEqual(texts(ui.cards()[0], '.card-level'), ['Lv 80 · P2']);
});

test('the detail panel follows the next card clicked and closes with its list', async () => {
  const ui = await open();
  card(ui, 'Ember <b>Edge</b>').click();
  assert.equal(isOpen(ui), true);
  assert.equal(ui.get('app').classList.contains('detail-open'), true);

  card(ui, 'Tide Lance').click();
  assert.equal(ui.find('.detail-name').textContent, 'Tide Lance');
  assert.equal(ui.document.querySelectorAll('.card.selected').length, 1);

  // a live update draws the cards again, with the same one marked
  ui.change({ weapons: data().weapons });
  assert.equal(ui.find('.card.selected'), card(ui, 'Tide Lance'));

  ui.click('[data-tab="summons"]');
  assert.equal(isOpen(ui), false);
  assert.equal(ui.get('app').classList.contains('detail-open'), false);

  ui.click('[data-tab="weapons"]');
  assert.equal(ui.document.querySelectorAll('.card.selected').length, 0);
  ui.cards()[0].click();
  ui.key('Escape');
  assert.equal(isOpen(ui), false);

  ui.cards()[0].click();
  ui.click('#detail-close');
  assert.equal(isOpen(ui), false);

  ui.cards()[0].click();
  ui.change({ weapons: [], characters: [] });
  assert.equal(isOpen(ui), false);
});

test('the Database button opens its panel; Escape and a click outside close it', async () => {
  const ui = await open();
  const button = ui.get('db-btn');
  const shown = () => !ui.get('sync-panel').classList.contains('hidden');
  assert.equal(shown(), false);

  button.click();
  assert.equal(shown(), true);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  ui.click('#sync-btn-weapons');
  assert.equal(shown(), true, 'a click inside closed it');

  ui.cards()[0].click();
  assert.equal(shown(), false);

  button.click();
  ui.get('export-db-btn').focus();
  ui.key('Escape');
  assert.equal(shown(), false);
  assert.equal(isOpen(ui), true, 'Escape closes the panel on top first');
  assert.equal(ui.document.activeElement, button);
  ui.key('Escape');
  assert.equal(isOpen(ui), false);
});

// The game's picture has its own element icon, so ours would be a second one
test('a card shows our element gem only when its picture cannot load', async () => {
  const ui = await open();
  const sword = card(ui, 'Ember <b>Edge</b>');
  assert.equal(cardGems(ui).length, 0, 'a gem lies on a picture');

  const img = sword.querySelector('.card-img');
  img.onerror();
  const fallback = sword.querySelector('.card-img-fallback');
  assert.equal(fallback.querySelector('.gem.fire')?.title, 'Fire');
  assert.equal(fallback.textContent, 'Ember <b>Edge</b>');
  assert.equal(fallback.querySelector('.fallback-name').title, 'Ember <b>Edge</b>');
  assert.equal(cardGems(ui).length, 1, 'another card got a gem too');

  // the filters and the detail panel keep theirs
  assert.equal(ui.get('element-filters').querySelectorAll('.gem').length, 6);
  sword.click();
  assert.ok(ui.find('.detail-element').querySelector('.gem.fire'));
});

test('the labels of a card sit together, In use before the place', async () => {
  const roster = data();
  roster.weapons[1].is_used = true;
  roster.weapons.push({ instance_id: 'd', master_id: '1', element: 'fire', evolution: 3, level: 1 });
  const ui = await openViewer(roster);
  ui.click('[data-tab="weapons"]');

  const labels = ui.cards().map(c => {
    const box = c.querySelector('.card-pic').querySelector('.card-tags');
    return box && box.children.map(tag => tag.textContent);
  });
  assert.deepEqual(labels.map(String).sort(), ['Crate ×3', 'In use', 'In use,Stash', 'null']);
});
