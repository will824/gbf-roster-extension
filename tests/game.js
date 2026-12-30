// Made-up game responses, shaped like the real list responses.

'use strict';

const PER_PAGE = 20;

const KINDS = {
  npc:    { category: 'characters', master: '3040000000' },
  weapon: { category: 'weapons',    master: '1040000000' },
  summon: { category: 'summons',    master: '2040000000' },
};

const NO_FILTER = { '5': '00000', '6': '000000', '8': '0000000000', '9': 0, '24': [], '56': '0' };
const FIRE      = { ...NO_FILTER, '6': '100000' };

const entry = (kind, id) => ({
  param:  { id, image_id: KINDS[kind].master, level: '1' },
  master: { id: KINDS[kind].master },
});

// ids('w', 1, 40) → w1 … w40
const ids = (prefix, from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);

// The response for page `page` of a list holding `all`
function listPage(kind, all, page, { options = {}, filter = NO_FILTER, ...overrides } = {}) {
  return {
    list:    all.slice((page - 1) * PER_PAGE, page * PER_PAGE).map(id => entry(kind, id)),
    current: page,
    last:    Math.ceil(all.length / PER_PAGE),
    count:   all.length,
    options: { tpl_type: kind, filter, sort: '1', sort_type: '0', ...options },
    ...overrides,
  };
}

const lastPage = all => Math.ceil(all.length / PER_PAGE);

const inventoryPath = (kind, page) => `/${kind}/list/${page}`;
const stashPath     = (kind, stash, page) => `/${kind}/container_list/${page}/${stash}`;

// Open the given inventory pages (all of them by default), one after another
async function browseInventory(page, kind, all, pages, options) {
  for (const n of pages || range(lastPage(all))) {
    await page.browse(inventoryPath(kind, n), listPage(kind, all, n, options));
  }
}

async function browseStash(page, kind, stash, all, pages, options) {
  for (const n of pages || range(lastPage(all))) {
    await page.browse(stashPath(kind, stash, n), listPage(kind, all, n, options));
  }
}

const range = n => Array.from({ length: n }, (_, i) => i + 1);

module.exports = {
  NO_FILTER, FIRE, entry, ids, listPage, lastPage, range,
  inventoryPath, stashPath, browseInventory, browseStash,
};
