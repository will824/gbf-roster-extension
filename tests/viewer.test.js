'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../viewer/viewer.js'), 'utf8');

function element(dataset = {}) {
  const classes = new Set();
  const attributes = new Map();
  const handlers = new Map();
  return {
    dataset,
    style: {},
    classList: {
      contains: name => classes.has(name),
      toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
    },
    setAttribute: (name, value) => attributes.set(name, value),
    getAttribute: name => attributes.get(name),
    addEventListener: (name, callback) => handlers.set(name, callback),
    dispatch: (name, event) => handlers.get(name)?.(event),
    children: [],
    replaceChildren(...children) { this.children = children; },
    appendChild(child) { this.children.push(child); },
  };
}

function viewer() {
  const places = Object.fromEntries(['inventory', 'stash', 'crate'].map(place => [place, element({ place })]));
  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const placeFilters = getElementById('place-filters');
  placeFilters.querySelectorAll = () => Object.values(places);

  const context = vm.createContext({
    document: { getElementById, createElement: () => element(), querySelectorAll: () => [], addEventListener() {} },
    chrome: { storage: {
      onChanged: { addListener() {} },
      local: { get: () => new Promise(() => {}) }, // Leave boot waiting for storage
    } },
    Option: function () {},
    clearTimeout() {},
  });
  vm.runInContext(source, context, { filename: 'viewer/viewer.js' });
  vm.runInContext(`
    activeTab = 'weapons';
    makeCard = item => item.instance_id;
    updatePageInfo = () => {};
  `, context);

  return {
    places,
    placeFilters,
    setItems(items) {
      context.savedItems = items;
      vm.runInContext('roster.weapons = readItems(savedItems); redraw();', context);
    },
    click(place) {
      placeFilters.dispatch('click', { target: { closest: () => places[place] } });
    },
    shown: () => getElementById('grid').children.filter(id => typeof id === 'string'),
  };
}

const inventory = { instance_id: 'bag', place: 'inventory' };
const legacy = { instance_id: 'legacy' };
const stashA = { instance_id: 'stash-a', place: 'stash:1' };
const stashB = { instance_id: 'stash-b', place: 'stash:2' };
const crate = { instance_id: 'gift', place: 'crate' };
const cratePage = { instance_id: 'gift-page', place: 'crate:page' };

test('place pills show the union of selected places and no selection shows all', () => {
  const ui = viewer();
  const all = ['bag', 'legacy', 'stash-a', 'stash-b', 'gift', 'gift-page'];
  ui.setItems([inventory, legacy, stashA, stashB, crate, cratePage]);

  ui.click('inventory');
  assert.deepEqual(ui.shown(), ['bag', 'legacy']);
  ui.click('stash');
  assert.deepEqual(ui.shown(), ['bag', 'legacy', 'stash-a', 'stash-b']);
  ui.click('crate');
  assert.deepEqual(ui.shown(), all);

  ui.click('inventory');
  ui.click('stash');
  assert.deepEqual(ui.shown(), ['gift', 'gift-page']);
  ui.click('crate');
  assert.deepEqual(ui.shown(), all);
});

test('disappearing places reset their pills while still available selections stay on', () => {
  const ui = viewer();
  ui.setItems([legacy, stashA, crate]);
  ui.click('stash');
  ui.click('crate');
  ui.setItems([legacy, stashA]);

  assert.equal(ui.places.crate.classList.contains('hidden'), true);
  assert.equal(ui.places.crate.getAttribute('aria-pressed'), 'false');
  assert.equal(ui.places.stash.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(ui.shown(), ['stash-a']);

  ui.setItems([legacy, crate]);
  assert.equal(ui.places.stash.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(ui.shown(), ['legacy', 'gift']);
});

test('place controls need two distinct places with items', () => {
  const ui = viewer();
  ui.setItems([stashA, stashB]);
  assert.equal(ui.placeFilters.classList.contains('hidden'), true);

  ui.setItems([legacy, stashA, stashB]);
  assert.equal(ui.placeFilters.classList.contains('hidden'), false);
  assert.equal(ui.places.inventory.classList.contains('hidden'), false);
  assert.equal(ui.places.stash.classList.contains('hidden'), false);
  assert.equal(ui.places.crate.classList.contains('hidden'), true);

  ui.setItems([]);
  assert.equal(ui.placeFilters.classList.contains('hidden'), true);
});

test('hiding the place controls clears the last selection before the controls return', () => {
  const ui = viewer();
  ui.setItems([legacy, stashA, stashB]);
  ui.click('stash');

  ui.setItems([stashA, stashB]);
  assert.equal(ui.placeFilters.classList.contains('hidden'), true);
  assert.equal(ui.places.stash.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(ui.shown(), ['stash-a', 'stash-b']);

  ui.setItems([legacy, stashA, stashB]);
  assert.deepEqual(ui.shown(), ['legacy', 'stash-a', 'stash-b']);
});

test('crate items with unknown levels and stars sort after equipment at zero', () => {
  const ui = viewer();
  ui.setItems([
    { instance_id: 'crate:1', place: 'crate:list', level: null, evolution: null },
    { instance_id: 'crate:2', place: 'crate:term' },
    { ...inventory, level: 0, evolution: 0 },
  ]);
  assert.deepEqual(ui.shown(), ['bag', 'crate:1', 'crate:2']);
});
