# Granblue Fantasy: how the game behaves, technically

What the browser version of the game sends, and how it behaves, as far as this project has seen it. For developers of GBF Roster and
related tools.

- **State:** 2026-12-31. **Seen on:** `https://game.granbluefantasy.jp`, English, Chrome, one account.
- **Not an official document.** Cygames can change any of this without notice.
- **Scope:** lists, items, stashes, crate, party and upgrade screens. Damage formulas, skills and raids are not covered.

## 1. How to read and update this

Every fact has a level of certainty:

| Mark | Meaning |
|---|---|
| **R** | Recorded: seen in the real game's answers |
| **D** | Derived: follows from recorded data or a comparison with the gbf.wiki table; it had no exceptions in the data checked |
| **A** | Assumed: plausible, or known from playing, but not checked |
| **?** | Unknown |

When something new is seen: change the entry, set its mark, and add a line to the change log (section 13) with the date and how it was seen.
**Never put real player IDs, instance IDs, names, messages or stash names in here.** All IDs below that belong to an account are made up.

## 2. Transport

| Fact | |
|---|---|
| The game is a single page; the screen is in the URL's hash (`#present`, `#list`, `#container`, `#party`...) | R |
| Data comes as JSON over `XMLHttpRequest`, from the page's own origin. Wrapping `fetch` too costs little, but no list was seen to need it | R |
| Paths ending in `/content/...` answer with `data` (the screen's HTML, URL-encoded), `option` (settings and texts, sometimes useful data) and `display_list` | R |
| Paths without `content` answer with plain JSON data | R |
| Lists are asked for again each time a list is opened, page by page. No answer was seen to come from a cache of the page | R |
| Inventory and stash lists are `POST`; crate lists are `GET`. Methods of party and material lists: not recorded | R / ? |
| Numbers are not consistent: the same kind of value is a number in one answer and a string of digits in another. IDs too | R |
| Background noise to ignore: `/an/z/<n>` , `/rest/sound/...`, `/present/present_count` | R |

**Consequence for code:** read numbers and IDs from both forms, keep IDs as text, and treat a missing field, `null`, `0`, `""` and `[]` as
different things. See section 5.

## 3. IDs

| ID | Form | |
|---|---|---|
| Instance ID (`param.id`) | One owned copy. 8 to 10 digits, number or text. Unique per category; never compare across categories | R |
| Master ID (`master.id`) | What the item is. 10 digits. The key for the wiki tables | R |
| Crate ID (`id` of a gift) | A number series of its own, so it can equal the instance ID of an unrelated item | R / A |
| Stash ID (`id` of a stash) | 7 digits seen. Belongs to the account | R |

**An item keeps its instance ID when it moves between stash and inventory** (R, one summon). **A gift gets a new ID when it is picked up**
(R, one weapon): the crate ID never appears in the inventory.

### What a master ID says (D)

| Digits | Meaning |
|---|---|
| 1 | `1` weapon, `2` summon, `3` character |
| 2-3 | Rarity: `01` N, `02` R, `03` SR, `04` SSR |
| 4 | `0` in everything seen |
| 5 (weapons only) | Type: `0` sabre, `1` dagger, `2` spear, `3` axe, `4` staff, `5` gun, `6` melee, `7` bow, `8` harp, `9` katana |

The weapon type matched all but 3 of about 3,000 weapons in the wiki table; those 3 are "boost" items under `9`.

### Codes

| Code | Values | |
|---|---|---|
| `rarity` | `1` N, `2` R, `3` SR, `4` SSR | R |
| `attribute` (element) | `1` fire, `2` water, `3` earth, `4` wind, `5` light, `6` dark | R (names in the crate's filter) |
| `kind` of a weapon gift, and `specialty` of a character | `1` sabre, `2` dagger, `3` spear, `4` axe, `5` staff, `6` gun, `7` melee, `8` bow, `9` harp, `10` katana. That is digit 5 of the master ID plus one | D |
| `item_kind_id` | `1` weapon, `2` summon. More in section 8 | R |

Inventory and stash rows have **no element field**; it comes from the wiki table by master ID.

## 4. Lists of owned items

| Path | What | Says where the item is? | |
|---|---|---|---|
| `/npc/list/<page>` | Characters | Inventory | R |
| `/weapon/list/<page>`, `/summon/list/<page>` | Inventory | Inventory | R |
| `/weapon/container_list/<page>/<stash>`, `/summon/container_list/<page>/<stash>` | One stash | That stash | R |
| `/party/npcs/<...>/<page?>` | Choosing a character for a party | No | R |
| `/party/weapon/pc/<...>`, `/party/summon/pc/<...>` | Choosing a weapon or summon | No | R |
| `/weapon/enhancement_materials/<weapon>/<page?>` | Weapons usable as material | No | R |

The other numbers in the party paths look like party, slot and page (A).

### Paging of inventory and stash lists (R)

```
{ list: [...], first: 1, last: 12, prev: 0, next: 2, count: 237, current: 1,
  options: { sort_type, sort, filter, number, max_number, ... }, default_selector, has_default_selector }
```

- **20 rows a page.** `last = ceil(count / 20)`; the last page has the rest.
- `current` equals the page in the path. `count` is the number of rows **with the filter applied**.
- An empty stash: `list: []`, `count: 0`, `last: 0`, `next: 0`, but `current: 1` and `first: 1`.
- The first page is the start. The player goes from page to page; the game does not send them all.
- A full list seen from first to last page had no row twice, and its rows added up to `count` (672 characters, 34 pages).

### Filter and sort (R)

`options.filter` is an object with numbered keys. Weapons have about 35, summons about 19, characters 10; stash lists have two fewer for
summons.

| Key | Meaning | Form |
|---|---|---|
| `5` | Rarity | Bits as text, `"00000"` |
| `6` | Element | Bits as text, `"000000"` |
| `8` | Weapon type (D: ten digits) | Bits as text, `"0000000000"` |
| `24`, `51`-`55` | ? | Lists |
| `56` | ? | `"0"` or `0` |
| others | ? | Numbers |

- **No filter** means every value is text of zeros, `0` or `[]`. Anything else is a filter.
- **The game remembers filters**, also between sessions. The weapon list may therefore always be filtered without the player noticing.
- Party and material lists have their own filter, often with an element already chosen.
- `sort` (for example `{"1":[5,4]}`) and `sort_type` (a number) give the order. The meaning of the numbers is unknown; it is enough to notice
  a change.

## 5. Rows

A row is `{ param: {...}, master: {...}, is_used, ... }`: `param` is this copy, `master` is the kind of item.

**Missing, `null` and empty**
- Party and material lists have the same fields as the inventory. Left out in the recorded pages: `is_mypage` (characters) and
  `can_not_upgrade_at_item` (many weapons; also in the inventory, for the same kind of weapon). (R)
- `null` in an awakening field means "none", not "unknown". (R)
- Empty things are sent as `""`, `0`, `[]` or `false`, depending on the field. (R)

### Weapons

| Field | Meaning | |
|---|---|---|
| `param.level`, `param.evolution` | Level and uncap stars. Highest level by stars: 0: 40, 1: 60, 2: 80 (summons), 3: 100, 4: 150, 5: 200, 6: 250 | R / D |
| `param.phase` | Transcendence stage | A |
| `master.max_evolution_level` | Highest uncap possible. Always `3 + release_max_evolution_level` | D |
| `param.skill_level` | Skill level, text | R |
| `param.image_id` | Picture. A suffix after `_` is a variant | R |
| `param.bonus_attack`, `param.bonus_hp` | Bonus from plus marks or similar | A |
| `param.is_locked` | Protected | R |
| `master.skill1_image` ... `skill4_image` | Skill icon names, for example `skill_atk_a_6_4`. No skill names or values are in the list | R |
| `master.is_group` | Number of a weapon series, `""` for none. Which number is which: ? | R |
| `param.augment_skill_info` | List of lists: `[[{ skill_id, effect_value, show_value: "+3.5%", depth }, ...]]` | R |
| `param.arousal` | Awakening: `is_arousal_weapon`, `level`, `max_level`, `form`, `form_name` (Attack, Special, Multiattack...), `is_complete_condition`, `release_conditions: [{ condition_type, condition_value, is_cleared }]` | R |
| `param.odiant` | `is_odiant_weapon`, `exorcision_level`, `max_exorcision_level`, `reduction_effect_value` | R |
| `param.bullet` | `[]`, or an object with `max_set_count` | R |
| `is_used` | In use in a party | R |

`condition_value` (100, 150 or 200 seen) is the number of battles needed to unlock the awakening (A).

### Summons

`param`: `id`, `image_id`, `level`, `attack`, `hp`, `total`, `quality`, `evolution`, `phase`, `is_locked`. `master`: as for weapons, plus
`is_temporary`, `message_popup`. `row`: `is_used`, `is_mypage` (shown on the home screen), `is_release`, `is_exclude`. `quality` is the
number of plus marks (A). (R)

### Characters

| Field | Meaning | |
|---|---|---|
| `param.image_id_2` | `<master ID>_<art>`, then `_<costume number>` or `_st<style>`: `..._01`, `..._03`, `..._04`, `..._81`, `..._01_101`, `..._01_st2` | R |
| `param.evolution` | Uncap stars. Level 100 at 5, up to 150 at 6. Art `03` was only seen with 5 stars, `04` with 6 | D |
| `param.style` | Chosen style, `1` or `2` | R |
| `param.arousal_level` | Awakening, 1 to 10 | R |
| `param.has_npcaugment_constant` | Has a perpetuity ring | A |
| `master.specialty` | List of weapon types, see section 3 | R |
| `param.lb_class` | A number that only rises with play. Meaning: ? | R |
| `param.npczenith_point` | Extended mastery points | A |

## 6. Stashes (R)

- Up to 6 weapon and 6 summon stashes, 400 items each. The inventory holds up to 900 weapons and 900 summons (depends on the account).
- **Opening the stash screen** asks for `GET /container/content/index`. Its `option.container_info.list` names all of them at once:

```
{ weapon: { "1": { id: "4000001", type: "weapon", name: "My swords", number: "237", max: 400, no: "1", symbolmark_list: [...] }, ... },
  summon: { "1": {...}, ... } }
```

- `number` is how many items it holds, `no` its number on the screen, `name` what the player called it. The default is `"Summon Stash "`, with
  a space at the end; for weapons presumably `"Weapon Stash "` (A).
- `id` is the `<stash>` of `container_list`.
- **Moving items** first asks `GET /rest/container/popup_move_list/weapon` or `.../summon`: the same entries as an array, with the inventory in
  front (`id: 0`, `no: "0"`). The move itself is `/container/move`; its content is not recorded.
- `/container/content/list/<stash>` (the screen of one stash) has no name in it, but a list of weapon skills for the filter:
  `option.weapon_skill_filter_list`, with skill IDs and icon names.
- After a move, both lists change at once: `count` goes down in one and up in the other, and items shift between pages.

## 7. Using items up

Selling, reducing and using as material remove the item from its list without the list saying what is gone. The answers of these screens were
seen by path only: `/weapon/list_sell/<page>`, `/weapon/list_evolution/<page>`, `/weapon/list_enhancement/<page>`,
`/weapon/evolution_materials/<weapon>/<page>`, `/item/evolution_items/...`, `/weapon/item_evolution_cost`. **Their content is unknown.** (R / ?)

## 8. Crate

### Lists (R)

| Path | What |
|---|---|
| `/present/list/<kind>/<filter>/<page>` and `.../<page>/0` | Gifts without a time limit. The first page may come without the `/0` |
| `/present/term/<kind>/<filter>/<page>/0/0` | Gifts with a time limit |

- `<kind>`: `0` everything, `1` weapons, `2` summons, `3` characters, `4` other.
- `<filter>`: `0` for none, else for example `2_4` (SSR) or `3_1` (fire). The answer's `sort` object names them: `2_1` to `2_4` rarity, `3_1` to
  `3_6` element, `1_<n>` item kinds.
- **10 gifts a page.** The answer has `count`, `first`, `prev`, `next`, `last`, but **no `current`**. Empty: `count: 0`, `last: 0`.
- `count_info`: how many of that kind the account holds and may hold (`current_count`, `max_count`); zeros for `0` and `4`.
- A gift in both `0` and `1` or `2` has the same ID.

### A gift (R)

`id`, `item_kind_id`, `item_id` (the master ID for weapons and summons), `item_image_id`, `rarity`, `attribute`, `kind`, `number` (copies),
`received_at` (`"0"` while not picked up), `created_at` (text such as `10:03 a.m., Dec 31, 2026 (JST)`), and `delivered_at`,
`receive_term_at` for time-limited ones. **No level, uncap or skill level.** Other fields hold the player's ID and message texts: do not keep
them. `item_id` can be missing for things like rupies.

`item_kind_id` as the filter names them: 4 item, 6 wonder, 7 rupie, 8 draw ticket, 9 crystal, 10 treasure, 17 power-up, 19 CP, 22 token,
25 event item, 40 EMP, 55 bonus item, 67 weapon skill item, 73 ring, 75 recycling, 99 artifact. (R for the names, A that both numbers are the
same series; 1 and 2 are weapon and summon in gifts, while the filter lists 37 and 38 for them.)

### Picking up (R)

| Path (all `POST`) | `presents` | `already_received` | `expired_present` |
|---|---|---|---|
| `/present/receive` | One object | `[]` | `[]` |
| `/present/term_receive_all` | List | `[]` | `[]` |
| `/present/receive_all` | List | `[]` | **Missing** |

- The gifts in `presents` are the ones picked up, with their crate IDs. The new instance ID is not in the answer.
- `/present/receive_all_confirm/...` and `/present/term_receive_all_confirm/...` come first and pick up nothing.
- After a pick-up the crate's page is asked for again, with a lower `count`.
- "Receive all" was recorded without a weapon or summon among the gifts.

## 9. Party and upgrade screens

Seen by path only, content not read: `/party/deck`, `/party/deck/<n>`, `/party/candidate_npc/<id>`, `/weapon/weapon/<id>/<n>`,
`/summon/summon/<id>/<n>`, `/npc/npc/<id>`, `/weapon/weapon_base`. `/party/deck` is the likely source of saved parties and grids. (R / ?)

`/weapon/weapon/<id>/-1`, the details of one weapon, was recorded in part. It has more than the list: `param.max_level`, `next_exp`,
`augment_id_list`, `transcendence_pu_flag`; `master.name`, `attribute` (element), `kind`. (R)

Lists of support summons and `candidate_npc` may show items the player does not own: never save them as owned. (A)

## 10. Pictures (R)

`https://prd-game-a-granbluefantasy.akamaized.net/assets/img/sp/assets/` + `npc/m/<master>_<art>.jpg`, `weapon/m/<image>.jpg`,
`summon/m/<master>.jpg`. Character art is `01`, `03`, `04` or `81`. The pictures already show the game's own rarity and element marks.

## 11. gbf.wiki tables

- Read through its Cargo API; the tables are characters, weapons and summons, with `id`, `name`, `element`, `rarity`, `series` and `type`. (R)
- About 90 weapon rows have no usable ID and cannot be matched. (R)
- Texts can contain HTML entities, sometimes escaped twice. Treat every value as text. (R)

## 12. Rules for tools that keep a copy of the roster

1. An item that is missing from a list with pages is gone from **that** list only after a complete, unfiltered pass: every page seen, no ID
   twice, as many IDs as `count`. Two other answers prove that items are gone:
   - **A confirmed crate pick-up**: a successful answer of one of the three `POST` paths in section 8. The gifts in `presents` have left the
     crate, if `already_received` and `expired_present` are empty lists (after "Receive all" they may also be missing) and every gift has a
     readable `id` and `item_kind_id`. It says nothing about the inventory list.
   - **A list the game itself reports as empty**: an unfiltered list of one stash, or of the weapons or the summons of one crate tab, with no
     rows, `count: 0`, page 1 and `last: 0` (for a stash also `last: 1`). Only that list is empty then. An empty **inventory** list proves
     nothing.
2. One item leaving and another arriving during the pass leaves `count` unchanged. A page seen again with other IDs, or an ID on two pages, shows it.
3. Party and material lists prove nothing about where an item is or what is missing.
4. Numbers that contradict each other prove nothing. Keep an item too long rather than delete an owned one.
5. A change seen in one place (a move, a pick-up) makes older pages of the other place doubtful too.
6. Read and pass on; never change a request or an answer, and send none of your own.

### Open questions

| Question | How to find out |
|---|---|
| Does a **weapon** keep its instance ID after a move, and after an uncap? | Move one; uncap one; compare |
| What do sell, reduce and uncap answers contain? | Record one of each |
| "Receive all" with weapons or summons among the gifts; an answer with expired gifts | Record when it happens |
| What is in `/party/deck`? Needed for reading real grids | Record it |
| Meaning of `lb_class`, `is_group` and most filter keys | Compare with the game's screens |
| Is anything different in Japanese, in the app, or for other accounts? | Another player's recording |

## 13. Change log

| Date | Change | Seen in |
|---|---|---|
| 2026-12-31 | First version | Recordings of lists (12-30), crate, stashes and a debug log of a full test (all 12-31); comparison with an export and the wiki table of late December |
