'use strict';

// What content.js does to the page's own requests, and what it reads from them

const { test } = require('node:test');
const assert = require('node:assert');
const { load } = require('./harness');

const GAME = 'https://game.granbluefantasy.jp';

const BODY = JSON.stringify({
  list: [{ param: { id: 'i1', image_id: '1040000000' }, master: { id: '1040000000' } }],
  options: {},
});

// Path, category and place of every list page the extension reads
const ROUTES = [
  ['/npc/list/1',                        'characters', 'inventory'],
  ['/weapon/list/2',                     'weapons',    'inventory'],
  ['/summon/list/3/',                    'summons',    'inventory'],
  ['/weapon/container_list/1/7',         'weapons',    'stash:7'],
  ['/summon/container_list/2/a-b',       'summons',    'stash:a-b'],
  ['/party/npcs/1',                      'characters', null],
  ['/party/weapon',                      'weapons',    null],
  ['/party/summon/3',                    'summons',    null],
  ['/weapon/enhancement_materials/1',    'weapons',    null],
];

const UNRELATED = [
  '/quest/content/supporter/1',
  '/summon/content/supporter/1',
  '/npc/container_list/1/7',
  '/weapon/list/one',
  '/party/job',
  '/assets/list.json',
  'https://example.com/weapon/list/1',
  `${GAME}.example.com/weapon/list/1`,
];

const tick = () => new Promise(resolve => setImmediate(resolve));

// A game window whose XHR and fetch record what is done with a response
function createWindow() {
  const seen = { posted: [], cloned: 0, read: 0, parsed: 0, listeners: 0, fetched: [] };
  const net  = { body: BODY, status: 200, responseType: '', fetchError: null, bodyError: null, sendError: null, cloneError: null };

  function FakeXHR() {
    const handlers = [];
    this.readyState = 0;
    this.addEventListener = (_type, fn) => { seen.listeners++; handlers.push(fn); };
    this.open = (...args) => { this.opened = args; this.readyState = 1; return 'opened'; };
    this.send = (...args) => {
      if (net.sendError) throw net.sendError;
      this.sentArgs = args;
      this.readyState = 4;
      this.status = net.status;
      handlers.forEach(fn => fn());
      return 'sent';
    };
    Object.defineProperty(this, 'responseText', {
      get: () => {
        seen.read++;
        if (net.responseType === 'json') throw new Error('InvalidStateError');
        return net.body;
      },
    });
  }
  FakeXHR.DONE = 4;

  const listeners = [];
  const window = {
    location: { href: `${GAME}/`, origin: GAME },
    XMLHttpRequest: FakeXHR,
    fetch: async (...args) => {
      seen.fetched.push(args);
      if (net.fetchError) throw net.fetchError;
      const body = net.body;
      const bodyError = net.bodyError;
      net.response = {
        ok: net.status >= 200 && net.status < 300,
        clone: () => {
          if (net.cloneError) throw net.cloneError;
          seen.cloned++;
          return { text: async () => { if (bodyError) throw bodyError; return body; } };
        },
      };
      return net.response;
    },
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); },
    postMessage: data => {
      if (data.__gbfRoster) seen.posted.push(data);
      listeners.forEach(fn => fn({ source: window, data }));
    },
  };
  const json = {
    parse: text => { seen.parsed++; return JSON.parse(text); },
    stringify: JSON.stringify,
  };
  load('content.js', { window, JSON: json });
  window.postMessage({ __gbfRosterSync: true, syncEnabled: true, session: null });   // as bridge.js does

  return {
    window,
    seen,
    net,
    FakeXHR,
    async fetch(input, init) {
      const response = await window.fetch(input, init);
      await tick();
      return response;
    },
    xhr(url, xhr = new window.XMLHttpRequest()) {
      xhr.open('GET', url);
      xhr.send();
      return xhr;
    },
  };
}

const captured = seen => seen.posted.map(({ category, place }) => [category, place]);

for (const [path, category, place] of ROUTES) {
  test(`${path} is captured through fetch`, async () => {
    for (const input of [`${path}?_=1`, `${GAME}${path}`, { url: `${GAME}${path}` }, new URL(path, GAME)]) {
      const game = createWindow();

      await game.fetch(input);

      assert.deepStrictEqual(captured(game.seen), [[category, place]]);
      assert.strictEqual(game.seen.parsed, 1);
    }
  });

  test(`${path} is captured through XHR`, () => {
    const game = createWindow();

    game.xhr(`${path}?_=1`);

    assert.deepStrictEqual(captured(game.seen), [[category, place]]);
  });
}

test('other fetch responses are neither copied nor parsed', async () => {
  const game = createWindow();

  for (const path of UNRELATED) await game.fetch(path);

  assert.deepStrictEqual([game.seen.cloned, game.seen.parsed, game.seen.posted.length], [0, 0, 0]);
});

test('other XHR responses are neither read nor parsed', () => {
  const game = createWindow();

  for (const path of UNRELATED) game.xhr(path);

  assert.deepStrictEqual([game.seen.read, game.seen.parsed, game.seen.posted.length], [0, 0, 0]);
});

test('nothing is copied while sync is paused', async () => {
  const game = createWindow();
  game.window.postMessage({ __gbfRosterSync: true, syncEnabled: false });

  await game.fetch('/weapon/list/1');
  game.xhr('/weapon/list/1');

  assert.deepStrictEqual([game.seen.cloned, game.seen.read, game.seen.parsed], [0, 0, 0]);
});

test('fetch hands the page its own arguments and response', async () => {
  const game = createWindow();
  const init = { method: 'POST', body: 'x' };

  for (const path of ['/weapon/list/1', '/quest/start']) {
    const response = await game.fetch(path, init);

    assert.strictEqual(response, game.net.response);
    assert.deepStrictEqual(game.seen.fetched.at(-1), [path, init]);
    assert.strictEqual(game.seen.fetched.at(-1)[1], init);
  }
});

test('a failed fetch fails for the page in the same way', async () => {
  const game = createWindow();
  game.net.fetchError = new TypeError('Failed to fetch');

  for (const path of ['/weapon/list/1', '/quest/start']) {
    await assert.rejects(game.window.fetch(path), error => error === game.net.fetchError);
  }
});

// node:test fails a test that leaves a rejection unhandled
test('a body that cannot be read or parsed causes no unhandled rejection', async () => {
  for (const change of [{ bodyError: new Error('aborted') }, { body: '{not json' }]) {
    const game = createWindow();
    Object.assign(game.net, change);

    const response = await game.fetch('/weapon/list/1');
    await tick();

    assert.strictEqual(response, game.net.response);
    assert.deepStrictEqual(game.seen.posted, []);
  }
});

test('a response that cannot be copied still reaches the page', async () => {
  const game = createWindow();
  game.net.cloneError = new TypeError('body already used');

  const response = await game.fetch('/weapon/list/1');

  assert.strictEqual(response, game.net.response);
});

test('XHR passes open, send and their failures through', () => {
  const game = createWindow();
  const xhr = new game.window.XMLHttpRequest();

  assert.strictEqual(xhr.open('POST', '/weapon/list/1', true, 'u', 'p'), 'opened');
  assert.deepStrictEqual(xhr.opened, ['POST', '/weapon/list/1', true, 'u', 'p']);
  assert.strictEqual(xhr.send('body'), 'sent');
  assert.deepStrictEqual(xhr.sentArgs, ['body']);

  game.net.sendError = new Error('NetworkError');
  assert.throws(() => xhr.send(), error => error === game.net.sendError);

  assert.strictEqual(game.window.XMLHttpRequest.DONE, 4);
  assert.strictEqual(game.window.XMLHttpRequest.prototype, game.FakeXHR.prototype);
});

test('XHR responses the extension cannot use are ignored quietly', () => {
  for (const change of [{ status: 404 }, { responseType: 'json' }, { body: '{not json' }, { body: '<html>' }]) {
    const game = createWindow();
    Object.assign(game.net, change);

    game.xhr('/weapon/list/1');

    assert.deepStrictEqual(game.seen.posted, []);
  }
});

test('a reused XHR has one listener and captures each response once', () => {
  const game = createWindow();

  const xhr = game.xhr('/weapon/list/1');
  game.xhr('/quest/start', xhr);
  game.xhr('/summon/list/1', xhr);

  assert.strictEqual(game.seen.listeners, 1);
  assert.deepStrictEqual(captured(game.seen), [['weapons', 'inventory'], ['summons', 'inventory']]);
});
