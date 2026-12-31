// Runs viewer/viewer.js on the elements of viewer/viewer.html with a small
// document of its own: enough of the DOM for the page's controls, no layout.

'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');
const { randomUUID } = require('node:crypto');

const VIEWER = path.join(__dirname, '../viewer');
const VOID = new Set(['meta', 'link', 'input', 'img', 'br', 'line', 'rect', 'circle', 'ellipse', 'path', 'polyline']);

// ".a.b", "#id", "tag" and "[attr]": what viewer.js and these tests ask for
function matches(node, selector) {
  // one element at a time: a descendant selector would match nothing and pass silently
  if (/[\s>+~](?![^\[]*\])/.test(selector)) throw new Error(`unsupported selector: ${selector}`);
  const parts = selector.match(/^[a-z0-9]+|[.#][\w-]+|\[[\w-]+(="[^"]*")?\]/gi);
  return parts.every(part => {
    if (part[0] === '.') return node.classList.contains(part.slice(1));
    if (part[0] === '#') return node.id === part.slice(1);
    if (part[0] === '[') {
      const [name, value] = part.slice(1, -1).split('=');
      const actual = node.getAttribute(name);
      return value === undefined ? actual !== null : actual === value.slice(1, -1);
    }
    return node.tagName === part.toUpperCase();
  });
}

function createDocument() {
  const document = { listeners: {}, activeElement: null };

  class Element {
    constructor(tag) {
      Object.assign(this, { tagName: tag.toUpperCase(), parentNode: null, childNodes: [], attributes: new Map(), style: {}, listeners: {} });
      this.dataset = new Proxy({}, {
        get: (_, name) => this.getAttribute(`data-${String(name)}`) ?? undefined,
        set: (_, name, value) => (this.setAttribute(`data-${String(name)}`, value), true),
      });
      const names = () => (this.getAttribute('class') || '').split(/\s+/).filter(Boolean);
      const write = list => this.setAttribute('class', list.join(' '));
      this.classList = {
        contains: name => names().includes(name),
        add: (...list) => write([...new Set([...names(), ...list])]),
        remove: (...list) => write(names().filter(n => !list.includes(n))),
        toggle: (name, on = !names().includes(name)) => (on ? this.classList.add(name) : this.classList.remove(name), on),
      };
    }

    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }

    get id() { return this.getAttribute('id') || ''; }
    get className() { return this.getAttribute('class') || ''; }
    set className(value) { this.setAttribute('class', value); }
    get title() { return this.getAttribute('title') || ''; }
    set title(value) { this.setAttribute('title', value); }

    get children() { return this.childNodes.filter(n => n instanceof Element); }
    get firstChild() { return this.childNodes[0] || null; }
    get parentElement() { return this.parentNode; }
    get isConnected() { return this === document.body || !!this.parentNode?.isConnected; }
    get textContent() { return this.childNodes.map(n => (n instanceof Element ? n.textContent : n)).join(''); }
    set textContent(value) { this.replaceChildren(String(value)); }

    contains(node) { return !!node && (node === this || this.contains(node.parentNode)); }

    detach() {
      if (!this.parentNode) return;
      // moving or removing an element takes the focus from it, as in a browser
      if (this.contains(document.activeElement)) document.activeElement = document.body;
      this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
      this.parentNode = null;
    }

    insertBefore(node, reference) {
      if (node instanceof Element) { node.detach(); node.parentNode = this; }
      const at = reference ? this.childNodes.indexOf(reference) : -1;
      if (at < 0) this.childNodes.push(node);
      else this.childNodes.splice(at, 0, node);
      return node;
    }
    appendChild(node) { return this.insertBefore(node, null); }
    append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
    prepend(node) { this.insertBefore(node, this.firstChild); }
    remove() { this.detach(); }
    replaceChildren(...nodes) {
      [...this.children].forEach(n => n.detach());
      this.childNodes = [];
      this.append(...nodes);
    }

    descendants() { return this.children.flatMap(n => [n, ...n.descendants()]); }
    querySelectorAll(selector) { return this.descendants().filter(n => matches(n, selector)); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    closest(selector) { return matches(this, selector) ? this : this.parentNode?.closest(selector) || null; }

    addEventListener(name, callback) { (this.listeners[name] ||= []).push(callback); }
    dispatch(name, extra = {}) {
      const event = { target: this, preventDefault() {}, ...extra };
      const path = [];
      for (let n = this; n; n = n.parentNode) path.push(n);
      if (this.isConnected) path.push(document);
      path.forEach(n => (n.listeners[name] || []).forEach(callback => callback.call(n, event)));
    }
    click() { this.dispatch('click'); }
    focus() { document.activeElement = this; }
  }

  document.createElement = tag => new Element(tag);
  document.body = new Element('body');
  document.activeElement = document.body;
  document.getElementById = id => document.body.descendants().find(n => n.id === id) || null;
  document.querySelectorAll = selector => document.body.querySelectorAll(selector);
  document.querySelector = selector => document.body.querySelector(selector);
  document.addEventListener = (name, callback) => (document.listeners[name] ||= []).push(callback);

  // the body of viewer.html
  const html = fs.readFileSync(path.join(VIEWER, 'viewer.html'), 'utf8')
    .match(/<body>([\s\S]*)<\/body>/)[1]
    .replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/g, '');
  const stack = [document.body];
  for (const [, closing, tag, attributes, selfClosing, text] of html.matchAll(/<(\/)?([a-zA-Z0-9]+)((?:[^>"]|"[^"]*")*?)(\/)?>|([^<]+)/g)) {
    const parent = stack[stack.length - 1];
    if (text !== undefined) {
      if (text.trim()) parent.appendChild(text.replace(/\s+/g, ' '));
    } else if (closing) {
      stack.pop();
    } else {
      const node = new Element(tag);
      for (const [, name, value] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) node.setAttribute(name, value || '');
      parent.appendChild(node);
      if (!selfClosing && !VOID.has(tag)) stack.push(node);
    }
  }
  // a menu starts on its first option
  document.body.querySelectorAll('select').forEach(menu => { menu.value = menu.querySelector('option')?.getAttribute('value') ?? ''; });

  return document;
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

// Opens the viewer on `data` (chrome.storage.local). Pass the `localStorage` of
// an earlier page to open it again.
// `reply` answers the messages the page sends to background.js, `session` is
// chrome.storage.session, and `failSet` is why the page cannot save.
async function openViewer(data = {}, { localStorage = fakeLocalStorage(), reply = () => ({ ok: true }), session = {}, failSet = null } = {}) {
  const document = createDocument();
  const writes = [];          // what the page saves to chrome.storage.local
  const downloads = [];       // what the page offers as a file
  const timers = new Map();
  let timer = 0;
  let onChanged;

  const context = vm.createContext({
    document,
    localStorage,
    crypto: { randomUUID },
    console: { log() {}, warn() {}, error() {} },
    Option: function (text, value) {
      const option = document.createElement('option');
      option.setAttribute('value', value);
      option.textContent = text;
      return option;
    },
    setTimeout: callback => (timers.set(++timer, callback), timer),
    clearTimeout: id => timers.delete(id),
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    URL: { createObjectURL: blob => (downloads.push(JSON.parse(blob.text)), 'blob:test'), revokeObjectURL() {} },
    chrome: {
      storage: {
        local: {
          get: async keys => structuredClone(Object.fromEntries([].concat(keys).filter(k => k in data).map(k => [k, data[k]]))),
          set: async values => { if (failSet) throw new Error(failSet); writes.push(values); Object.assign(data, values); },
        },
        session: { get: async keys => structuredClone(Object.fromEntries([].concat(keys).filter(k => k in session).map(k => [k, session[k]]))) },
        onChanged: { addListener: callback => { onChanged = callback; } },
      },
      runtime: { sendMessage: async message => reply(message) },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(VIEWER, 'viewer.js'), 'utf8'), context, { filename: 'viewer/viewer.js' });
  await settle();

  const get = id => document.getElementById(id);
  const find = selector => document.querySelector(selector);
  const run = () => { const due = [...timers.values()]; timers.clear(); due.forEach(callback => callback()); };

  return {
    document, localStorage, writes, downloads, get, find, settle,
    click: selector => find(selector).click(),
    key: name => document.body.dispatch('keydown', { key: name }),
    choose(id, value) {
      const menu = get(id);
      menu.value = value;
      menu.dispatch('change');
    },
    // a change saved by background.js, and the redraw that follows it
    change(values, area = 'local') {
      const changes = Object.fromEntries(Object.entries(values).map(([k, newValue]) => [k, { newValue }]));
      Object.assign(area === 'local' ? data : session, values);
      onChanged(changes, area);
      run();
    },
    cards: () => document.querySelectorAll('.card'),
  };
}

function fakeLocalStorage() {
  const values = new Map();
  return {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

module.exports = { openViewer };
