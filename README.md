# GBF Roster

https://chromewebstore.google.com/detail/gbf-roster/ipabklkeidnhlijekjnokacjnomjjdpn

A Chrome Extension (Manifest V3) that passively captures your Granblue Fantasy inventory — characters, weapons, and summons — as you browse the game, and displays everything in a rich viewer with filters, sorting, search, and detailed stat panels.

---

## Features

### Capture
- **Passive capture** — no manual steps; data arrives automatically as you scroll through inventory pages in the game
- **XHR + Fetch interception** — works regardless of which network path the game uses
- **Sync toggle** — pause and resume capture at any time from the viewer header without reloading
- **Scan completeness indicator** — tracks which page you are on out of the total, warns if your last scan was filtered, and shows a "Last full sync" timestamp per category once a complete scan has been done

### Viewer
- **Live updates** — the viewer tab refreshes in real time as new data arrives (LIVE badge + session counter)
- **Three tabs** — Characters, Weapons, Summons, each with their own independent filter state
- **Header stats** — total count per category and a session counter showing items added since the viewer was opened

### Filters & Sorting
- **Element pills** — Fire, Water, Earth, Wind, Light, Dark (items with unknown element pass through all filters so they are never silently hidden)
- **Uncap (★) dropdown** — filter by 0★ through 6★
- **Rarity dropdown** — SSR / SR / R (available on all three tabs)
- **Series dropdown** — weapons and summons only; populated dynamically from DB data
- **Weapon type dropdown** — Sword, Dagger, Axe, etc. (weapons tab)
- **Character type / race / weapon dropdowns** — three independent dropdowns for character-specific attributes (characters tab)
- **"In Use" pill** — show only items currently equipped in a party
- **"Ring" pill** — show only characters who have the NPC augment (star ring) unlocked (characters tab)
- **Sort** — by Stars (uncap, default), Level, Name, or Master ID
- **Free-text search** — matches name, Master ID, or instance ID

### Card View
- **Full / Compact toggle** — switch between large cards and a dense grid
- **Badges** — Ring, Ascension tier (Tx), Party, Phase (Px), Arousal level (Ax), Augment bonus, Quality (Qx), and more shown directly on cards
- **Element-coloured borders** — cards are visually colour-coded by element

### Detail Panel
- Click any card to open a slide-in panel with the item's artwork and a full stat table
- **Wiki Page link** — opens the gbf.wiki article for that item directly
- **Characters**: element, uncap, level, type, race, weapon proficiency, arousal level, ring status, party status, instance ID, last synced
- **Weapons**: element, uncap, level, phase, skill level, series, type, arousal (level / max / form), bonus ATK/HP, skill names, augment list, in-use status, instance ID, last synced
- **Summons**: element, uncap, level, phase, quality, series, main/sub status, premium flag, in-use status, instance ID, last synced

### Team Tab (Fire)
- Suggests a **weapon grid** and a **character team** from the items you already captured, for Exo Sagittarius or for normal attacks
- **Fixed rules, no AI** — the same roster always gives the same answer
- Matches on **master ID**, so each version of a character (for example Percival and Grand Percival) has its own tags and score
- Options for main-hand weapon type, main summon, and the HP your team usually stays at
- Shows why each pick was made, and lists the Fire SSRs you own that have no tags yet
- The search runs in the background, so a large inventory takes a few seconds to answer without freezing the page
- Read-only: it never clicks or plays anything in the game
- Skill keys on Dark Opus and Ultima weapons are assumed, not read, and a few values are estimates (marked with `~`)

To add or correct a character or weapon, edit `data/fire-tags.json`. To change how much each tag counts, edit `WEIGHTS` and `ASSUME` in `viewer/suggester.js`.

### Database Enrichment
- Pulls names, element, series, type, race, weapon proficiency, rarity, and wiki page name from the [gbf.wiki](https://gbf.wiki) Cargo API
- Per-table sync buttons with entry count and "last synced X ago" timestamps
- Cached in `chrome.storage.local` — only re-fetches when you click Sync
- Automatically enriches element on newly captured items using cached DB data
- Arcarum summons are indexed at their in-game ID (wiki ID + 77 000) so lookups resolve correctly

### Import / Export
- **Export roster** — downloads `gbf_roster_YYYY-MM-DD.json` with all captured items
- **Import roster** — merges a previously exported JSON into current data (deduplicates by instance ID)
- **Export DB** — bundles all three DB tables into a single file for offline or shared use
- **Import DB** — load a previously exported DB bundle (detected automatically from the same Import button)
- **Clear** — wipes all storage (roster + pagination + sync state + session counter) via a single button

---

## Installation

This extension is not on the Chrome Web Store. Install it as an unpacked extension:

1. Download or clone this repository
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer mode** (toggle in the top-right)
4. Click **Load unpacked** and select the project folder (the one containing `manifest.json`)
5. The GBF Roster icon will appear in your toolbar

---

## Usage

1. Open [Granblue Fantasy](https://game.granbluefantasy.jp) in Chrome
2. Click the GBF Roster icon to open the viewer tab (keep it open in a second tab)
3. Navigate to your **Characters**, **Weapons**, or **Summons** inventory in the game and scroll through all pages — data is captured automatically
4. Use the filters, dropdowns, and search bar in the viewer to explore your roster

> **Tip:** Browse each inventory category without any in-game filters active so the extension can detect a complete scan. If you see "Last scan was filtered" in the header, browse the category again with "All" selected in the game.

---

## Scan Completeness

The section header shows a scan status message for each category:

| Status | Meaning |
|---|---|
| `✓ All captured — scroll again for new items` | You have scrolled through all pages with no filter active |
| `⚠ Page X / Y — scroll to load remaining` | More pages exist that have not been captured yet |
| `⚠ Last scan was filtered — browse all items for full status` | The last captured page used an in-game filter; totals may be incomplete |
| `Last full sync: <date>` | Timestamp of the most recent complete unfiltered scan |

---

## Database Sync

1. Open the viewer tab
2. In the **Database** panel below the header, click **Sync** next to each category
3. The panel shows entry counts and how long ago each table was last synced

The DB is required for names, elements, and most filter dropdowns to work. It only needs to be re-synced when you want fresh wiki data.

Use **Export DB** to bundle all three tables and **Import** to restore them later.

---

## File Structure

```
gbf-roster-extension/
├── manifest.json      — MV3 manifest (version 1.2.0)
├── background.js      — Service worker: viewer tab, storage merge/clear, DB fetch relay
├── content.js         — MAIN world: XHR + fetch intercept, item parsers, filter detection
├── bridge.js          — ISOLATED world: relays postMessage → chrome.runtime.sendMessage
├── data/
│   └── fire-tags.json — Fire weapon skills and character tags, keyed by master ID
├── viewer/
│   ├── viewer.html    — Viewer tab UI
│   ├── suggester.js   — Scoring rules for the Team tab
│   ├── suggester-worker.js — Runs the rules in a background thread
│   ├── viewer.js      — Filters, rendering, DB loading, import/export, detail panel
│   └── viewer.css     — Dark GBF-themed styles
└── icons/
    └── icon16/48/128.png
```

---

## Permissions

| Permission | Reason |
|---|---|
| `storage` | Persist captured roster, pagination state, and DB cache locally |
| `tabs` | Open / focus the viewer tab on icon click |
| `game.granbluefantasy.jp` | Inject content scripts to intercept inventory API calls |
| `gbf.wiki` | Background fetch of DB data (bypasses CORS restrictions on the viewer page) |

---

## Privacy

All data is stored **locally** in your browser's extension storage (`chrome.storage.local`). Nothing is sent to any external server. The only outbound requests are the optional DB syncs to gbf.wiki, which are read-only and fetch publicly available game data.

---

## License

[MIT](LICENSE) — © 2026 will824

---

## Credits

Master IDs and item names in `data/fire-tags.json` come from [GBFAL](https://github.com/MizaGBF/GBFAL) (MIT License, © MizaGBF). Weapon skills and character notes were summarized from [kamigame.jp](https://kamigame.jp/) guides; each character entry links its source page.

---

## Disclaimer

This is an unofficial fan tool. Granblue Fantasy and all related assets are property of Cygames, Inc. This extension does not modify the game, extract paid content, or violate the game's terms of service. No Cygames assets are included in this repository.
