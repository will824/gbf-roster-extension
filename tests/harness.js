// Loads content.js, bridge.js and background.js as the browser would, with a
// fake game window and a fake chrome, so tests drive them from a game response
// to stored data.

'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');
const { randomUUID } = require('node:crypto');

const ROOT        = path.join(__dirname, '..');
const EXT_ID      = 'test-extension';
const EXT_URL     = `chrome-extension://${EXT_ID}/`;
const GAME        = 'https://game.granbluefantasy.jp';
const GAME_SENDER   = { id: EXT_ID, tab: { id: 1 }, url: `${GAME}/#quest` };
const VIEWER_SENDER = { id: EXT_ID, tab: { id: 2 }, url: `${EXT_URL}viewer/viewer.html` };

const quiet = { log() {}, warn() {}, error() {} };
const tick  = () => new Promise(resolve => setImmediate(resolve));

function load(file, globals) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  vm.runInNewContext(source, { console: quiet, URL, ...globals }, { filename: file });
}

// chrome.storage.local: asynchronous and copying, like the real one
function fakeStorage(initial) {
  const data = structuredClone(initial);
  const storage = {
    data,
    listeners: [],            // chrome.storage.onChanged of the game pages
    failNextSet: null,
    quota: Infinity,          // in bytes, counted as Chrome does: keys and JSON values
    used: (all = data) => Object.entries(all).reduce((sum, [k, v]) => sum + Buffer.byteLength(k + (JSON.stringify(v) ?? '')), 0),
    async get(keys) {
      await tick();
      const out = {};
      [].concat(keys).forEach(k => { if (k in data) out[k] = structuredClone(data[k]); });
      return out;
    },
    async set(values) {
      await tick();
      const error = storage.failNextSet;
      storage.failNextSet = null;
      if (error) throw new Error(error);
      if (storage.quota < Infinity && storage.used({ ...data, ...values }) > storage.quota) {
        throw new Error('Resource::kQuotaBytes quota exceeded');
      }
      Object.assign(data, structuredClone(values));
      const changes = Object.fromEntries(Object.entries(values).map(([k, newValue]) => [k, { newValue }]));
      storage.listeners.forEach(fn => fn(structuredClone(changes), 'local'));
    },
    async remove(keys) {
      await tick();
      [].concat(keys).forEach(k => delete data[k]);
    },
  };
  return storage;
}

// `wiki` is what every fetch answers. Passing the `storage` and `session` of an
// earlier extension starts its service worker again on what it left behind.
function createExtension(initial = {}, { wiki = [{ id: '1' }], storage = fakeStorage(initial), session = fakeStorage({}) } = {}) {
  const clock   = { now: 1_000_000_000 };
  const fetched = [];
  let listener;
  let installed;

  class FakeDate extends Date {
    static now() { return clock.now; }
  }

  load('background.js', {
    Date: FakeDate,
    crypto: { randomUUID },
    fetch: async url => {
      fetched.push(url);
      return { ok: true, json: async () => structuredClone(wiki) };
    },
    chrome: {
      storage: { local: storage, session },
      runtime: {
        id: EXT_ID,
        getURL: file => EXT_URL + file,
        onMessage: { addListener: fn => { listener = fn; } },
        onInstalled: { addListener: fn => { installed = fn; } },
      },
      action: { onClicked: { addListener() {} } },
      tabs: {},
      windows: {},
    },
  });

  return {
    storage,
    session,
    install: () => installed({ reason: 'update' }),
    clock,
    fetched,
    data: storage.data,
    send(msg, sender) {
      return new Promise((resolve, reject) => {
        const async = listener(structuredClone(msg), sender, answer => resolve(structuredClone(answer)));
        if (async !== true) reject(new Error(`no answer for ${msg?.type}`));
      });
    },
  };
}

// A game tab: content.js and bridge.js sharing one window. A `slow` page hears
// of the stored state only after greet(); a `deaf` one gets no storage events.
function createPage(extension, { slow = false } = {}) {
  const listeners = [];
  const sent      = [];    // what the bridge sent to the background
  const answers   = [];
  let nextBody = '';
  let nextStatus = 200;
  let held = null;         // while set, answers wait for it
  let heldBody = null;     // likewise their bodies
  const greetings = [];
  const page = { extension, deaf: false };

  function FakeXHR() {
    const handlers = [];
    this.open = () => {};
    this.send = () => {
      const [status, body] = [nextStatus, nextBody];
      const answer = () => {
        this.readyState = 4;
        this.status = status;
        this.responseText = body;
        handlers.forEach(fn => fn());
      };
      if (held) held.then(answer);
      else answer();
    };
    this.addEventListener = (_type, fn) => handlers.push(fn);
  }

  const window = {
    location: { href: `${GAME}/`, origin: GAME },
    XMLHttpRequest: FakeXHR,
    fetch: async () => {
      const [status, body] = [nextStatus, nextBody];
      await held;
      return { ok: status >= 200 && status < 300, clone: () => ({ text: async () => { await heldBody; return body; } }) };
    },
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); },
    postMessage: data => listeners.forEach(fn => fn({ source: window, data: structuredClone(data) })),
  };

  load('content.js', { window });
  load('bridge.js', {
    window,
    chrome: {
      runtime: {
        sendMessage: msg => {
          sent.push(structuredClone(msg));
          const answer = page.extension.send(msg, GAME_SENDER);
          answers.push(answer);
          return answer;
        },
      },
      storage: {
        local: {
          get: (keys, callback) => {
            const { data } = extension.storage;
            const answer = () => callback(structuredClone(Object.fromEntries([].concat(keys).filter(k => k in data).map(k => [k, data[k]]))));
            if (slow) greetings.push(answer);
            else answer();
          },
        },
        onChanged: { addListener: fn => extension.storage.listeners.push((...args) => page.deaf || fn(...args)) },
      },
    },
  });

  async function settle() {
    for (let i = 0; i < 3; i++) await tick();
    return Promise.all(answers.splice(0));
  }

  return Object.assign(page, {
    window,
    sent,
    greet() {
      slow = false;
      greetings.splice(0).forEach(answer => answer());
    },
    // The game sends a request; answer() lets the response come in. Through 'body'
    // the response is there at once and only its body is late.
    async request(route, response, { method = 'GET', via = 'fetch' } = {}) {
      let release;
      const wait = new Promise(resolve => { release = resolve; });
      if (via === 'body') heldBody = wait;
      else held = wait;
      nextBody = JSON.stringify(response);
      nextStatus = 200;
      if (via !== 'xhr') {
        window.fetch(route, { method });
      } else {
        const xhr = new window.XMLHttpRequest();
        xhr.open(method, route);
        xhr.send();
      }
      held = null;
      await tick();
      heldBody = null;
      return {
        async answer() {
          release();
          await tick();
          return settle();
        },
      };
    },
    // The game requests `route` and receives `response`
    async browse(route, response, { method = 'GET', status = 200, raw = JSON.stringify(response) } = {}) {
      nextBody = raw;
      nextStatus = status;
      await window.fetch(`${route}?_=1&uid=2`, { method });
      return settle();
    },
    async browseXHR(route, response, { method = 'POST', status = 200, raw = JSON.stringify(response), xhr = new window.XMLHttpRequest() } = {}) {
      nextBody = raw;
      nextStatus = status;
      xhr.open(method, new URL(`${route}?_=1&uid=2`, GAME).href);
      xhr.send();
      return settle();
    },
  });
}

module.exports = { load, createExtension, createPage, GAME_SENDER, VIEWER_SENDER, EXT_ID };
