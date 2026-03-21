# GBF Roster

A Chrome Extension (Manifest V3) that passively captures your Granblue Fantasy inventory — characters, weapons, and summons — as you browse the game, and displays everything in a rich viewer with filters, search, and detail panels.

---

## Features

- **Passive capture** — no manual export needed; just browse your in-game inventory pages
- **Live viewer** — opens in a dedicated tab, updates in real time as data arrives
- **Element, uncap, rarity, series, type** filters + free-text search
- **Full / Compact** card view toggle
- **Detail panel** — click any card for full stats
- **DB enrichment** — syncs names, element, series, and type from gbf.wiki so cards are labelled correctly
- **Import / Export** — save your roster as JSON; export/import the DB cache for offline use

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
2. Navigate to your **Characters**, **Weapons**, or **Summons** inventory pages — the extension captures data automatically as pages load
3. Click the GBF Roster toolbar icon to open the viewer tab
4. Use the element pills, uncap filters, dropdowns, and search bar to explore your roster

> **Tip:** Browse each inventory page with different element filters active to ensure element data is captured. Or sync the database (see below) to auto-assign elements from the wiki.

---

## Database Sync

The viewer enriches your roster with names, element, series, and type pulled from [gbf.wiki](https://gbf.wiki). To load this data:

1. Open the viewer tab
2. Expand the **Database** panel below the header
3. Click **Sync** next to Characters, Weapons, and Summons

Data is cached in the extension's local storage — you only need to re-sync when you want updated wiki data.

You can also export the DB cache to a JSON file (**Export DB** button) and import it later for offline use.

---

## Import / Export

### Export roster
Click **Export** in the viewer header to download `gbf_roster_YYYY-MM-DD.json` — a snapshot of all captured items.

### Import roster
Click **Import** and select a previously exported roster JSON to merge it into your current data (deduplicates by item instance ID).

### Export / Import DB cache
Use **Export DB** in the Database panel to bundle all three DB tables into one file. Import it with the same **Import** button — the extension detects the file type automatically.

---

## File Structure

```
gbf-roster-extension/
├── manifest.json      — MV3 manifest
├── background.js      — Service worker: viewer tab management, storage merge, DB fetch relay
├── content.js         — MAIN world: XHR + fetch intercept, item parsers
├── bridge.js          — ISOLATED world: relays postMessage → chrome.runtime.sendMessage
├── viewer/
│   ├── viewer.html    — Viewer tab UI
│   ├── viewer.js      — All viewer logic: DB loading, filters, rendering, import/export
│   └── viewer.css     — Dark GBF-themed styles
└── icons/
    └── icon16/48/128.png
```

---

## Permissions

| Permission | Reason |
|---|---|
| `storage` | Persist captured roster and DB cache locally |
| `tabs` | Open / focus the viewer tab on icon click |
| `game.granbluefantasy.jp` | Inject content script to intercept inventory API calls |
| `gbf.wiki` | Background fetch of DB data (bypasses CORS on the viewer page) |

---

## Privacy

All data is stored **locally** in your browser's extension storage (`chrome.storage.local`). Nothing is sent to any external server. The only outbound requests are the optional DB syncs to gbf.wiki, which are read-only and fetch publicly available game data.

---

## License

[MIT](LICENSE) — © 2026 will824

---

## Disclaimer

This is an unofficial fan tool. Granblue Fantasy and all related assets are property of Cygames, Inc. This extension does not modify the game, extract paid content, or violate the game's terms of service. No Cygames assets are included in this repository.
