'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createExtension, createPage } = require('./harness');
const { ids, listPage, inventoryPath, browseInventory } = require('./game');

// An import by v1.1.0 could save entries that are not items
const UNUSABLE = [null, 7, 'w1', [], true];

const KINDS = { npc: 'characters', weapon: 'weapons', summon: 'summons' };

for (const [kind, category] of Object.entries(KINDS)) {
  for (const entry of UNUSABLE) {
    test(`a saved ${JSON.stringify(entry)} among the ${category} does not stop captures`, async () => {
      const ext = createExtension({ [category]: [entry, { instance_id: 'kept', master_id: '1' }] });
      const page = createPage(ext);

      const [answer] = await page.browse(inventoryPath(kind, 1), listPage(kind, ids('i', 1, 40), 1));

      assert.strictEqual(answer.ok, true);
      assert.deepStrictEqual(ext.data[category].map(i => i.instance_id), ['kept', ...ids('i', 1, 20)]);
    });
  }
}

test('a complete scan still removes what it did not see when the list holds a null', async () => {
  const ext = createExtension({ weapons: [null, { instance_id: 'gone' }, { instance_id: 'w1' }] });

  await browseInventory(createPage(ext), 'weapon', ids('w', 1, 30));

  assert.deepStrictEqual(ext.data.weapons.map(i => i.instance_id), ids('w', 1, 30));
});
