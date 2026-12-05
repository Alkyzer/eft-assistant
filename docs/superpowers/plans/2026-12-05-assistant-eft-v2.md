# Assistant EFT v2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Fix quest availability (trader loyalty levels + community corrections), add raid map layers, add a French « Histoire » tab with the 10 story chapters.

**Architecture:** Same static no-build app. New data: `data/overlay.json` (vendored snapshot of tarkovtracker-org tarkov-data-overlay v1.67, MIT, via the public fork MiwiDots/tarkov-data-overlay), `data/story-fr.json` (French translation of the story chapters, authored in this plan). Pure logic stays unit-tested with `node --test`.

**Spec:** `docs/specs/2026-12-05-assistant-eft-design.md` + decisions approved by Arthur on 2026-12-05 (recorded below).

## Decisions approved by Arthur (2026-12-05)
1. Since 1.0 most quests unlock by **trader loyalty level (LL)**, not PMC level. Réglages gets one LL selector (1–4) per trader; a quest whose overlay/API `traderRequirements` has `requirementType: 'level'` above the player's LL for that trader is **blocked** with reason `LL ${n} requis chez ${trader}`. Other trader requirement types stay indicative.
2. Apply the community overlay corrections to tasks (fields: `traderRequirements`, `minPlayerLevel`, `objectives`, `taskRequirements`, `experience`, `finishRewards`, `name`, `wikiLink`; `disabled: true` removes the task). `tasksAdd` entries are appended only if their shape matches the app's task shape after conversion; prestige-only tasks (`requiredPrestige`) are skipped.
3. Story chapters: new tab « Histoire » (#histoire). 10 chapters from overlay `storyChapters`, objectives translated into French, each objective checkable, chapter prerequisites (`chapterRequirements`), `notes`, `mutuallyExclusiveWith` and `endingId` flagged (« Choix exclusif », « Mène à une fin »). No map positions exist for story objectives.
4. Map layers (toggleable, off by default except Transits and Portes): locked doors/trunks with key name (`locks`), transits with French description (`transits`), boss spawn zones with spawn chance and escort (`bosses`), hazards (`hazards`: mines, snipers), levers (`switches`), stationary weapons (`stationaryWeapons`).

## Global Constraints
- All UI text French; API strings via textContent only.
- No npm runtime deps; Leaflet 1.9.4 from cdnjs.
- Overlay source at runtime: try `https://raw.githubusercontent.com/MiwiDots/tarkov-data-overlay/main/dist/overlay.json` (8 s timeout); on failure use vendored `data/overlay.json`. Never block app start on the overlay.
- Progress additions must stay backward compatible with saved `eft-assistant:v1` progress and export codes (`EFT1:`): new fields `settings.loyalty: {[traderName]: 1..4}` (default 1) and `story: string[]` (completed story objective ids), both optional when importing.
- Credits footer/README: add « Corrections et chapitres d'histoire : TarkovTracker tarkov-data-overlay (MIT) ».
- Fixtures: `tests/fixtures/json-tarkov-dev-sample.json`, `tests/fixtures/json-customs-layers.json` (live excerpts), `data/overlay.json`.

## Review Focus
1. Old saved progress / old export codes without `loyalty`/`story` must load (defaults applied).
2. A quest requiring LL 2 at Prapor is blocked at LL 1 and available at LL 2; `completeWithPrereqs` must not bypass LL (it only completes prerequisite quests).
3. A disabled overlay task must not appear in Quêtes, mapScores or firNeeds.
4. Story objective with `mutuallyExclusiveWith`: checking one shows the other as « fermé ».
5. Map layers must not hurt raid readability: off by default except Transits and Portes; no layer crashes when a map has none of that layer.

---

### Task 9: Overlay corrections + loyalty-level gating
**Files:** Create `js/overlay.js`, `tests/overlay.test.js`; modify `js/api.js` (or `js/app.js`) to apply overlay after data load, `js/progress.js` (loyalty, story fields + import/export compat), `js/quests.js` (`questState` LL gate), `js/views/settings.js` (LL selectors), README credits.
**Interfaces — Produces:** `applyOverlay(data:{tasks,maps}, overlay): {tasks,maps}` (pure); `loadOverlay({fetchFn}) → overlay` (remote then vendored); `questState` reason `LL ${n} requis chez ${traderName}`.
- [ ] Tests first: apply overlay to the json fixture (a task from the fixture gets corrected traderRequirements from overlay when ids match — build a minimal overlay object in the test); disabled task removed; LL gate block/unblock (RF2); old progress/export without loyalty loads (RF1); disabled task absent from mapScores/firNeeds (RF3).
- [ ] Implement, `npm test` green, Playwright `?demo` still clean, commit `feat: community overlay corrections and trader loyalty gating`.

### Task 10: Raid map layers
**Files:** modify `js/api.js` (MAPS_QUERY add `locks{lockType key{id name shortName} needsPower position{x y z}} hazards{hazardType name position{x y z}} bosses{boss{name normalizedName} spawnChance spawnLocations{name chance} escorts{boss{name} amount{count chance}}} stationaryWeapons{stationaryWeapon{name shortName} position{x y z}} switches{name position{x y z}} transits{description position{x y z}}` — validate against /home/claude/recon/tarkov-api/schema-static.mjs and adapt names), `js/jsonsource.js` (convert the same from json: locks.key → items_fr name; mobs/escort names via maps_fr; stationaryWeapon names via maps_fr `<id> ShortName`; hazards name via maps_fr; transits description via maps_fr), `js/views/map.js` (layers + legend), `data/demo.json` (a few of each on customs), styles.
- [ ] Tests on `tests/fixtures/json-customs-layers.json`: French key name for a lock (« Clé du poste de contrôle militaire des douanes »), transit « Transit vers la base militaire », boss Reshala 60 % with zones Dortoirs/Nouvelle station-service/Forteresse, hazard « Mine terrestre », lever « Interrupteur d'alimentation ZB-013 », weapon « AGS-30 »; map with no layers renders (RF5).
- [ ] Boss marker: bosses have zone names and some positions; place a marker at each position given (cap 3 per zone), label « Reshala · 60 % » with zone name; bosses without positions are listed in the side panel only.
- [ ] Implement, tests, Playwright (`?demo#carte`, toggles, no console errors), commit `feat: raid map layers (doors, transits, bosses, hazards, levers, weapons)`.

### Task 11: Histoire tab (story chapters in French)
**Files:** Create `data/story-fr.json` (`{chapters:{[id]:{name,description,notes,activation}}, objectives:{[objectiveId]: "texte français"}}` — translate ALL 10 chapters and 388 objectives from `data/overlay.json` into natural game French, keeping proper nouns: trader names, item names as used in the French client when known, map names in French: Douanes, Bois, Échangeur, Littoral, Réserve, Phare, Usine, Rues de Tarkov, Laboratoire, Ground Zero), `js/story.js` (pure: chapter state `done|available|locked` from chapterRequirements and completed objectives; exclusive handling), `js/views/story.js`, nav tab « Histoire », `tests/story.test.js`.
- [ ] Tests: chapter locked until its requirement chapter's main objectives are all done; checking an objective with `mutuallyExclusiveWith` marks the other closed (RF4); every overlay objective id has a French entry (coverage test over data/overlay.json vs data/story-fr.json); untranslated fallback shows English.
- [ ] View: chapters in `order`, progress bar per chapter, « Comment le lancer » (activation summary), notes, objectives checklist (main first, optional marked « facultatif »), « Choix exclusif » / « Mène à une fin » badges, wiki link.
- [ ] Implement, tests, Playwright, commit `feat: Histoire tab with the 10 story chapters in French`.
