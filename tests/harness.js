// Loads content.js, bridge.js and background.js as the browser would, with a
// fake game window and a fake chrome, so tests drive them from a game response
// to stored data.

'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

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
    failNextSet: null,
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
      Object.assign(data, structuredClone(values));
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

// A game tab: content.js and bridge.js sharing one window
function createPage(extension) {
  const listeners = [];
  const sent      = [];    // what the bridge sent to the background
  const answers   = [];
  let nextBody = '';
  let nextStatus = 200;

  function FakeXHR() {
    const handlers = [];
    this.open = () => {};
    this.send = () => {
      this.readyState = 4;
      this.status = nextStatus;
      this.responseText = nextBody;
      handlers.forEach(fn => fn());
    };
    this.addEventListener = (_type, fn) => handlers.push(fn);
  }

  const window = {
    location: { href: `${GAME}/`, origin: GAME },
    XMLHttpRequest: FakeXHR,
    fetch: async () => {
      const body = nextBody;
      return { ok: nextStatus >= 200 && nextStatus < 300, clone: () => ({ text: async () => body }) };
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
          const answer = extension.send(msg, GAME_SENDER);
          answers.push(answer);
          return answer;
        },
      },
      storage: {
        local: { get: (_key, callback) => callback({}) },
        onChanged: { addListener() {} },
      },
    },
  });

  async function settle() {
    for (let i = 0; i < 3; i++) await tick();
    return Promise.all(answers.splice(0));
  }

  return {
    window,
    sent,
    // The game requests `route` and receives `response`
    async browse(route, response, { method = 'GET', status = 200, raw = JSON.stringify(response) } = {}) {
      nextBody = raw;
      nextStatus = status;
      await window.fetch(`${route}?_=1&uid=2`, { method });
      return settle();
    },
    async browseXHR(route, response, { method = 'POST', status = 200, raw = JSON.stringify(response) } = {}) {
      nextBody = raw;
      nextStatus = status;
      const xhr = new window.XMLHttpRequest();
      xhr.open(method, new URL(`${route}?_=1&uid=2`, GAME).href);
      xhr.send();
      return settle();
    },
  };
}

module.exports = { load, createExtension, createPage, GAME_SENDER, VIEWER_SENDER, EXT_ID };
