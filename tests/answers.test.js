// Which answers of the game are read at all

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createExtension, createPage } = require('./harness');
const { listPage, inventoryPath, stashPath } = require('./game');

const stored = ext => (ext.data.weapons || []).map(i => i.instance_id).sort();
const STASH = stashPath('weapon', '7', 1);

async function withStash() {
  const ext = createExtension();
  const page = createPage(ext);
  await page.browse(STASH, listPage('weapon', ['keep'], 1));
  return { ext, page };
}

for (const via of ['browse', 'browseXHR']) {
  test(`${via}: an unsuccessful answer neither clears a stash nor adds an item`, async () => {
    const { ext, page } = await withStash();

    for (const status of [199, 304, 400, 403, 404, 500, 503]) {
      await page[via](STASH, listPage('weapon', [], 1), { status });
      for (const path of [inventoryPath('weapon', 1), '/party/weapon/1', '/weapon/enhancement_materials/1']) {
        await page[via](path, listPage('weapon', ['error page'], 1), { status });
      }
    }

    assert.deepEqual(stored(ext), ['keep']);
    assert.equal(page.sent.length, 1);
  });

  test(`${via}: lists are read from GET and POST only`, async () => {
    const { ext, page } = await withStash();

    for (const method of ['DELETE', 'PUT', 'PATCH', 'HEAD', 'OPTIONS', 'delete', '']) {
      await page[via](STASH, listPage('weapon', [], 1), { method });
      await page[via]('/party/weapon/1', listPage('weapon', ['other'], 1), { method });
    }
    assert.deepEqual(stored(ext), ['keep']);
    assert.equal(page.sent.length, 1);

    for (const [i, method] of ['GET', 'POST', 'get', 'post'].entries()) {
      for (const [n, path] of [inventoryPath('weapon', 2), STASH, '/party/weapon', '/weapon/enhancement_materials'].entries()) {
        await page[via](path, listPage('weapon', [`w${i}${n}`], 1), { method });
        assert.ok(stored(ext).includes(`w${i}${n}`), `${method} ${path}`);
      }
    }
  });

  test(`${via}: every successful status counts`, async () => {
    const { ext, page } = await withStash();
    await page[via](inventoryPath('weapon', 1), listPage('weapon', ['w201'], 1), { status: 201 });
    assert.deepEqual(stored(ext), ['keep', 'w201']);
  });

  test(`${via}: JSON may start with white space`, async () => {
    const { ext, page } = await withStash();
    const body = JSON.stringify(listPage('weapon', ['spaced'], 1));

    await page[via](inventoryPath('weapon', 1), null, { raw: ` \r\n\t${body}` });
    for (const raw of ['', ' \n', '\n<html>', ' [1]', ' {broken']) {
      await page[via](inventoryPath('weapon', 1), null, { raw });
    }

    assert.deepEqual(stored(ext), ['keep', 'spaced']);
    assert.equal(page.sent.length, 2);
  });
}
