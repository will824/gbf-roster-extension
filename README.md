# GBF Roster

https://chromewebstore.google.com/detail/gbf-roster/ipabklkeidnhlijekjnokacjnomjjdpn

A Chrome Extension (Manifest V3) that passively captures your Granblue Fantasy characters, weapons, and summons as you browse the game. It shows your roster with filters, sorting, search, and detailed stat panels.

---

## Features

### Capture
- **Passive capture** — data arrives automatically as you browse inventory, stashes, and the crate in the game
- **XHR + Fetch interception** — works regardless of which network path the game uses
- **Item capture** — reads inventory, stash, party, weapon enhancement material and crate lists, crate pick-up confirmations, and the numbers and names of your stashes
- **Sync toggle** — pause and resume capture at any time from the viewer header without reloading
- **Stashes** — weapons and summons in a stash are kept alongside your inventory, labelled with the stash's number, and scanned separately
- **Crate** — weapons and summons from the gift box have a **Crate** label and count towards the roster totals
- **Scan status** — shows how many pages of a scan have been seen, and a "Last full sync" timestamp per category once a complete inventory scan has been done

### Viewer
- **Live updates** — the viewer tab refreshes in real time as new data arrives; the LIVE badge flashes when items or scan progress change
- **Three tabs** — Characters, Weapons, Summons, each with its own filters; switching tabs resets the filters and the sort order, while the search text and card size stay
- **Totals** — each tab shows how many items it has; the header shows the items captured as new since the browser started ("This Session"; Clear resets it, imports do not count)
- **Sidebar** — tabs, search, filters, sort and card size are in a sidebar on the left
- **Hiding the sidebar** — **Hide filters** gives the cards the whole width. A slim bar that stays at the top keeps the tabs, the element gems, search, sort and card size; its **Filters** button brings the sidebar back. While **Stash** is on, the bar has the pills of the stashes too. The other filters are only in the sidebar: while some are on, the button shows how many and a line under the bar names them. The viewer remembers your choice
- **Database button** — in the header; opens the database tables with their Sync buttons and **Export DB**

### Filters & Sorting

**All tabs**

- **Element gems** — Fire, Water, Earth, Wind, Light, Dark, drawn for this extension (items with unknown element pass through all filters so they are never silently hidden)
- **Uncap (★) dropdown** — filter by 0★ through 6★. Crate items appear under **All ★**.
- **Rarity dropdown** — SSR / SR / R / N
- **"In Use" pill** — show only items currently equipped in a party
- **Sort** — by Stars (uncap, default), Level, Name, or Master ID. Crate items come last when sorting by Stars or Level.
- **Free-text search** — matches name, Master ID, or instance ID

**Tab-specific filters**

- **Characters** — character type, race, weapon speciality, and the **Ring** pill for characters with the NPC augment (star ring) unlocked
- **Weapons** — weapon type (Sword, Dagger, Axe, etc.)
- **Weapons and Summons** — series from the database and **Inventory**, **Stash**, and **Crate** place pills. The pills appear when the tab has items in at least two places, with a pill for each place represented. If all its items are in stashes, **Stash** appears alone as soon as there are at least two stash pills to choose from. Select one or more to show items in any selected place. With no pills selected, items from every place are shown.
- **Stashes** — while **Stash** is selected, there is a pill for each stash with items in this tab, such as `3 · My swords`. Select one or more; with none selected, all stashes are shown. Stashes whose number is not known yet share the pill **Other**. A name that does not fit is cut short; hover over it to read all that is saved. Names of more than 60 characters are shortened when they are saved, so their end is not shown anywhere.

When a roster-based dropdown loses its selected option, it returns to "All". When a selected place runs out of items, its pill turns off. All place selections clear if the pills are hidden. Selected stashes clear when **Stash** is turned off, the tab changes, or the stash has no items left.

### Card View
- **Full / Compact toggle** — switch between large cards and a dense grid
- **Wide cards** — each shows the item's whole picture, its name, series or character type, level and stars
- **Element** — an edge in the element's colour; the game's picture carries the element icon. If a picture cannot load, the card shows the element's gem with the name
- **Labels** — **In use**, **Stash 3** (only **Stash** while its number is not known) and **Crate** (with the quantity of a gift with several copies) in the top left corner of the picture, clear of the game's element icon and rarity. A gift in the crate says **No level yet**
- **Badges** — Ring, arousal tier of characters (Tx), Party / Main, Phase (Px), Arousal level of weapons (Ax), Augment bonus, Quality (Qx)
- **Images load as you scroll**, so a large list does not request them all at once

### Detail Panel
- Click any card to open a panel beside the list with the item's artwork (its name, if the image cannot load) and a full stat table. The list stays usable: click another card to show that one. **✕** or `Esc` closes it, and so does switching tabs
- **Wiki Page link** — opens the gbf.wiki article for that item directly
- **Characters**: element, uncap, level, type, race, weapon speciality, arousal level, ring status, in-use status, instance ID, last synced
- **Weapons**: element, uncap, level, phase, skill level, series, type, arousal (level / max / form), bonus ATK/HP, skill icon names, augment list, in-use status, instance ID, last synced
- **Summons**: element, uncap, level, phase, quality, series, main/sub status, premium flag, in-use status, instance ID, last synced
- **Weapons and summons in a stash** also show the stash's number and the name you gave it
- **Weapons and summons in the crate** show their location, including whether they are time-limited. A gift with multiple copies has one card with a quantity. The game gives no level, uncap, or skill level for gifts in the crate.

### Database Enrichment
- Imported, captured and wiki values are always shown as plain text; HTML entities in wiki names are decoded
- Pulls names, element, series, type, race, weapon speciality, rarity, and wiki page name from the [gbf.wiki](https://gbf.wiki) Cargo API
- Per-table sync buttons with entry count and "last synced X ago" timestamps
- Cached in `chrome.storage.local` — a table is downloaded when you open the viewer without it, and again only when you click Sync
- Automatically enriches element on newly captured items using cached DB data
- Arcarum summons are indexed at their in-game ID (wiki ID + 77 000) so lookups resolve correctly

### Import / Export
- **Export roster** — downloads `gbf_roster_YYYY-MM-DD.json` with all captured items, their element and where they are kept
- **Import roster** — adds the items of an exported JSON whose instance ID you do not have yet (see [Importing](#importing))
- **Export DB** — bundles the DB tables you have into a single file for offline or shared use
- **Import DB** — load a previously exported DB bundle (detected automatically from the same Import button)
- **Clear** — wipes the roster, the names of your stashes, scan state and session counter via a single button

---

## Installation

### From the Chrome Web Store

Install [GBF Roster](https://chromewebstore.google.com/detail/gbf-roster/ipabklkeidnhlijekjnokacjnomjjdpn). The GBF Roster icon will appear in your toolbar.

### Unpacked, for development

1. Download or clone this repository
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer mode** (toggle in the top-right)
4. Click **Load unpacked** and select the project folder (the one containing `manifest.json`)
5. The GBF Roster icon will appear in your toolbar

Either way, reload a game tab that was already open when you installed or updated the extension: until then, nothing is captured from it.

---

## Usage

1. Open [Granblue Fantasy](https://game.granbluefantasy.jp) in Chrome
2. Click the GBF Roster icon to open the viewer tab (keep it open in a second tab)
3. Navigate to your **Characters**, **Weapons**, or **Summons** inventory in the game, start at page 1 and go through all pages — data is captured automatically
4. Open your weapon and summon stashes too, if you use them. The stash screen, where the game lists them, gives the viewer their numbers and names
5. For the first crate scan, open the game's gift box. Browse from page 1 through the last page of **Weapons**, then **Summons**, with the in-game filter off. Repeat for the time-limited gifts.
6. Use the filters, dropdowns, and search bar in the viewer to explore your roster

> **Tip:** Browse without any in-game filter active. Filtered pages add and update items but do not count towards a scan.

---

## Scans, stashes, and the crate

Browsing the game adds and updates items. A complete scan can remove stale items. An empty stash or crate list and a confirmed crate pick-up can also remove items.

A scan covers one category in one place. For weapons and summons, the inventory, each stash, and each crate tab are scanned separately.

- Opening page 1 of an unfiltered list starts a scan. The other pages may follow in any order, and a page may be loaded again.
- It is complete once every page has been seen, no item was on two pages, and the number of items is exactly what the game says the list holds.
- It is dropped, and nothing is removed, when the list changes on the way: another number of items or pages, another sort order, a page that comes back with other items, an item that turns up on a second page, or a crate pick-up that changes the list. Pausing or resuming drops it too. Open page 1 to start again.
- It is also dropped when a page shows an item that was saved in another place, because both lists have changed then. After you move items between the inventory and a stash, the first scan can therefore end on the page that shows a moved item: go through the list again from page 1.
- Each page counts for 60 minutes.
- An answer of the game that contradicts itself, such as a page without the rows its numbers call for, or that holds rows the extension cannot read, ends the scan too. Its readable items are still added and updated. Failed requests are ignored.
- One limit: if one item leaves the list and another arrives while you are scanning, the total stays the same. If no page you load afterwards shows the change, an item that shifted onto a page you have already seen can be removed. It comes back when you view its page again.

**Used-up items** (sold, reduced, used as material) stay in the viewer until the next complete scan of the place they were in. When more items are saved for a place than the game says it holds, the viewer shows `N saved items may no longer exist - scan all pages to clean up`.

**Stashes**

- An inventory scan never removes an item the viewer knows is in a stash. A scan of one stash removes items from that stash only.
- Moving an item moves it in the viewer the next time you see it in its new place. If you complete an inventory scan before opening the stash you moved it to, it disappears until you open that stash.
- If you empty a stash, open it: its items are removed. An empty inventory list never removes anything.
- The number, the name and the item count of each stash come from the game's stash screen, and from the list it shows when you move items. After you rename a stash, open one of them again. Until then the viewer shows only `Stash`. The game's default name, such as "Weapon Stash", is left out.
- Names and counts are for display only. They never add, move or remove an item and do not count towards a scan. The viewer uses the count only to name a stash you have not opened yet: `Stash 5 · Rusty: 285 items, not opened yet`. Once you have opened a stash and it was empty, the viewer says nothing about it, whatever the older count says. If you fill it again later, it is mentioned again after you open one of its pages.
- Exported files hold no stash names. Items keep the place they were in, and the names come back when you open the stash screen.

**Crate**

- The crate's **Everything** tab and filtered pages add and update weapons and summons. For a scan, use the unfiltered **Weapons** or **Summons** list. Gifts with and without a time limit are scanned separately.
- A complete crate scan removes missing gifts from that category and crate tab. If its unfiltered first page reports an empty list, the viewer clears that category and tab. Inventory and stash items have their own scans.
- While syncing, a confirmed pick-up, of single gifts or with **Receive all**, removes the gifts from the viewer. Browse the inventory page where an item lands to capture it under its new ID. A pick-up during a scan of the crate or of the inventory ends that scan: start again from page 1. If capture was paused when you picked up the item, scan the crate again to remove the stale gift.

Party and weapon enhancement material screens add and update your items without moving or removing them. When a list shows only some details of an item, the others stay as they were saved. Other lists, such as support summons, are ignored.

Items saved by version 1.1.0 have no place and count as inventory items. If some of them are in a stash, open the stash before you complete an inventory scan; otherwise they are removed and come back when you next open it.

Above the cards the viewer sums up the scans of the tab in at most two lines (more only when a warning needs the room in a very narrow list). A text that does not fit is cut short; hover over it to read it all. Stashes you have not opened yet are mentioned even before the first item is captured. Lists without a complete scan are nothing to worry about: their items are shown like any others.

| Message | Meaning |
|---|---|
| `Not fully scanned yet: Inventory, Crate, 6 stashes` | These lists have had no complete scan. Click the line for a row per list with what to do there; `Esc` or a click elsewhere closes it |
| `Stash 3 · My swords: 3 of 12 pages` | A scan is running; more pages have to be seen. With several, the latest is shown and the others are counted (`+2 more`) |
| `✓ All captured — scroll again for new items` | The last scan of the inventory is complete. Other complete lists say so in the details |
| `Fully scanned: Crate, 3 stashes` | Nothing is missing. Click for the details |
| `Paused: nothing is being saved` | Capture is paused. An empty roster says so too, and how to resume. Importing a file still works |
| `The last page captured was filtered — it does not count towards a scan` | Turn the in-game filter off to scan |
| `⚠ N saved items may no longer exist - scan all pages to clean up` | More items are saved than the game says the list holds |
| `Last full sync: <date>` | Timestamp of the most recent complete inventory scan |

In the details:

| Row | Meaning |
|---|---|
| `Open page 1 and go through every page` | Nothing is being scanned, for example because the list changed during a scan, or because the scan was started by an earlier version |
| `X of Y pages — scroll to load remaining` | The scan is running |
| `Scan expired — open page 1 to start again` | The scan was not finished within 60 minutes |
| `285 items, not opened yet` | The game says this stash holds items, but no page of it was seen |

If saving the roster fails, the viewer shows the error until the next successful save of the roster. The notice can be lost in one case: the browser's 10 MB for the extension have too little room left for the message, even if they are not completely full, and you close the browser. It covers captures, roster imports and Clear, not the database: a failed database import or sync shows only a short message. Stash names that could not be saved are not reported: open the stash screen again.

**Pause** in the viewer's header stops capturing in every game tab. An answer to a request the game sent before or during the pause is not saved after you resume either: open that page again. The same goes for a list requested in the first moments of a game tab, before the extension knows whether it is paused.

---

## Importing

**Roster files.** The Import button accepts roster exports, including versions 1.1.0, 1.2.0 and 1.3.0. Items you already have are never changed. If an old roster holds two different items under one instance ID, both are kept, and no scan removes them; only Clear does. An item needs an instance ID and a master ID; text and whole numbers are IDs, blank text and 0 are not. Invalid numeric stats become 0 for inventory and stash items. Crate items keep their place, quantity, and unknown stats. The viewer reports `N added, N already there, N skipped`.

**Database files** replace a table, also one with the same date, but only if the new one has at least one row with a numeric ID. Otherwise the saved table is kept, and the viewer says which table was refused and why. Rows without a numeric ID are left out and counted, and the same applies to a sync from gbf.wiki.

When an import fails, the message says why:

| Message | Meaning |
|---|---|
| `the file is not valid JSON` | The file is damaged, or is not a JSON file |
| `this is not a GBF Roster file` | Valid JSON, but neither a roster nor a database export |
| `nothing usable in this file` | No item or table in it can be used; nothing was saved |
| `could not save: …` | The browser refused the write; nothing was saved |

---

## Database Sync

1. Open the viewer tab
2. Tables you do not have yet are downloaded by themselves; open **Database** in the header and click **Sync** to fetch one again
3. The panel shows entry counts and how long ago each table was last synced

The DB is required for names, elements, and most filter dropdowns to work. It only needs to be re-synced when you want fresh wiki data. If gbf.wiki answers with no usable rows, the saved table is kept and the viewer says so.

Use **Export DB** to bundle the tables you have and **Import** to restore them later.

---

## File Structure

```
gbf-roster-extension/
├── manifest.json      — MV3 manifest (version 1.3.0)
├── background.js      — Service worker: viewer tab, only writer of the roster, scans, DB fetch relay and table checks
├── content.js         — MAIN world: XHR + fetch intercept, item parsers, filter detection
├── bridge.js          — ISOLATED world: relays captures → chrome.runtime.sendMessage
├── viewer/
│   ├── viewer.html    — Viewer tab UI
│   ├── viewer.js      — Filters, rendering, DB loading, import/export, detail panel
│   ├── viewer.css     — Dark GBF-themed styles
│   ├── gems/          — The six element gems (our own SVG drawings)
│   └── fonts/         — Cinzel and Rajdhani (WOFF2) with their OFL licences
├── docs/              — How the game behaves, for developers
├── icons/
│   └── icon16/48/128.png
└── tests/             — Automated tests, not part of the extension
```

## Tests

With Node.js installed, run `node --test tests/` in the project folder. There is nothing else to install.

What the extension knows about the game (its lists, IDs, stashes and crate, and how certain each fact is) is written down in [docs/game-behavior.md](docs/game-behavior.md). Update it when a recording shows something new.

---

## Permissions

| Permission | Reason |
|---|---|
| `storage` | Persist captured roster, scan state, stash names, and DB cache locally; keep the session count, the IDs of picked-up crate items and the last failed save until the browser closes |
| `tabs` | Open / focus the viewer tab on icon click |
| `game.granbluefantasy.jp` | Inject content scripts to read the relevant item lists, crate pick-up confirmations, and the stash screen |
| `gbf.wiki` | Background fetch of DB data (bypasses CORS restrictions on the viewer page) |

---

## Privacy

Your roster, the numbers, names and item counts of your stashes, and the database are stored **locally** in your browser's extension storage (`chrome.storage.local`). `chrome.storage.session` keeps the session count, the IDs of crate items you picked up and the message of a failed save, until the browser closes. Whether the sidebar is hidden is kept in the viewer page's own `localStorage`. Your roster and your stash names are never uploaded.

The extension contacts two servers, both to read from them:

| Server | When | What for |
|---|---|---|
| `gbf.wiki` | When you open the viewer without one of the database tables, and when you click Sync | Downloading publicly available game data |
| The game's image server, `prd-game-a-granbluefantasy.akamaized.net` | When the viewer shows items | Item images. Each image address holds the item's ID, so the server sees which images you load |

Nothing else is contacted: the fonts are part of the extension. A link you click, such as a **Wiki Page**, opens that site as usual.

---

## License

[MIT](LICENSE) — © 2026 will824

---

## Disclaimer

This is an unofficial fan tool, and you use it at your own risk. It does not modify the game: it reads the game page's requests and responses, and never changes them.

Granblue Fantasy, the Cygames logos and all related assets are property of Cygames, Inc.
