# Assistant EFT — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static French-language web app (GitHub Pages) that tracks EFT quest progress, suggests the next raid, lists FIR items to keep, and shows an interactive map with extracts and the player's position read from screenshot filenames.

**Architecture:** Plain ES modules, no build step. Pure logic modules (quests, progress, geo, screenshot parsing) are unit-tested with `node --test`; browser-only modules (API fetch, folder watching, Leaflet map, views) are thin and verified in a browser with a `#demo` fixture mode. Data comes live from the tarkov.dev GraphQL API and is cached in localStorage.

**Tech Stack:** HTML/CSS/JS (ES2022 modules), Leaflet 1.9.4 from cdnjs, Node 20+ `node:test` for tests, GitHub Pages (deploy from `main` branch root).

**Spec:** `docs/specs/2026-12-05-assistant-eft-design.md`

**Reference source (read-only, for porting):** `the-hideout/tarkov-dev` — `src/pages/map/index.jsx` (`getCRS`, `applyRotation`, `pos`, `getBounds`, `markerIsOnLayer`), `src/features/quests/index.js` (availability rules), `src/data/maps.json` (calibration).

## Global Constraints

- All UI text in French. Data requested with `lang: fr`.
- No server, no build step, no npm runtime dependencies. Leaflet `1.9.4` from `https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/`.
- API endpoint: `https://api.tarkov.dev/graphql` (POST JSON `{query}`); `gameMode` is `regular` (PvP) or `pve`.
- Cache TTL: 6 hours. On fetch failure, use cache and show « Données du JJ/MM HH:MM (hors ligne) »; with no cache, show a full-screen error with a « Réessayer » button.
- Never read game memory or game files other than screenshot **filenames**.
- Progress stored in localStorage key `eft-assistant:v1`; export code = `EFT1:` + base64url(JSON).
- Folder watch: `showDirectoryPicker` (Chrome/Edge desktop), handle stored in IndexedDB db `eft-assistant`, store `handles`, key `screenshots`; poll every 1500 ms. Fallback: drag-and-drop a file or paste a filename.
- Footer credits: « Données et cartes : tarkov.dev — cartes SVG par Shebuka et contributeurs ».
- Readable at 360 px wide; tap targets ≥ 44 px; dark theme.

## Review Focus

1. Screenshot names with negative coordinates, a ` (1)` duplicate suffix, or `.jpg` extension must still parse; a non-EFT filename returns `null` and the UI says « Nom de capture non reconnu ».
2. A position outside every map's bounds shows « Position hors carte » instead of a misplaced marker.
3. Un-checking a quest also un-checks every completed quest that depends on it (otherwise availability lies).
4. A quest whose requirement has status `failed` (exclusive choice) must be shown as « Choix exclusif avec … », not as permanently blocked.
5. First visit with the API unreachable and no cache shows the error screen, not a blank page.

Each is pinned by a test in the owning task (marked **RF1–RF5**).

---

## File Structure

```
index.html            shell: tab bar, view containers, footer, Leaflet <link>/<script>
styles.css            all styles
js/app.js             boot: load settings/progress, fetch data, route tabs (#raid #carte #quetes #fir #reglages)
js/api.js             GraphQL queries, fetch + cache            (browser)
js/progress.js        progress model, persistence, export/import (pure + localStorage adapter)
js/quests.js          availability, completion cascade, map scoring, FIR list (pure)
js/geo.js             game coords ↔ map coords, floors, map lookup (pure)
js/screenshot.js      filename parser (pure) + FolderWatcher (browser)
js/views/raid.js      « Prochain raid » view
js/views/quests.js    « Quêtes » view
js/views/fir.js       « À garder » view
js/views/settings.js  « Réglages » view
js/views/map.js       Leaflet map view
data/maps.json        copy of tarkov-dev src/data/maps.json
data/demo.json        small fixture (2 maps, ~8 tasks) for #demo mode and tests
tests/*.test.js       node:test suites
README.md             usage + deploy
```

---

### Task 1: Progress model and persistence

**Files:** Create `package.json` (`{"type":"module","scripts":{"test":"node --test tests/"}}`), `js/progress.js`, `tests/progress.test.js`, `.gitignore`.

**Interfaces — Produces:**
- `type Progress = { completed: string[], settings: { level: number, faction: 'USEC'|'BEAR', gameMode: 'regular'|'pve' } }`
- `defaultProgress(): Progress` → `{completed: [], settings: {level: 1, faction: 'USEC', gameMode: 'regular'}}`
- `exportCode(p: Progress): string` / `importCode(code: string): Progress` (throws `Error('Code invalide')`)
- `loadProgress(storage = globalThis.localStorage): Progress` / `saveProgress(p, storage = globalThis.localStorage): void` — tolerate missing/throwing storage.

- [ ] **Step 1: Write failing tests** — `roundtrip export/import equals input`; `importCode('garbage')` throws `'Code invalide'`; `loadProgress` with a storage whose `getItem` throws returns `defaultProgress()`; `saveProgress` then `loadProgress` on a Map-backed fake storage returns the same object.
- [ ] **Step 2:** `npm test` → FAIL (module missing).
- [ ] **Step 3:** Implement in `js/progress.js` (base64url via `btoa`/`atob` on UTF-8 bytes; works in Node 20 and browsers).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: progress model and export code`.

### Task 2: Quest logic

**Files:** Create `js/quests.js`, `data/demo.json`, `tests/quests.test.js`.

**Task shape (from API, see Task 3 query):** `{id, name, minPlayerLevel, factionName: 'Any'|'USEC'|'BEAR', kappaRequired, wikiLink, trader:{name}, map:{normalizedName}|null, taskRequirements:[{task:{id,name}, status:string[]}], traderRequirements:[{trader:{name}, requirementType, value}], objectives:[{id, type, description, optional, maps:[{normalizedName}], count?, foundInRaid?, items?:[{id,name,shortName}], zones?:[{map:{normalizedName}}], requiredKeys?:[[{name}]]}]}`

**Interfaces — Produces:**
- `questState(task, progress, tasksById): {state: 'done'|'available'|'blocked'|'exclusive', reason: string}` — reasons (French): `Niveau ${n} requis`, `Terminer « ${name} » d'abord`, `Réservée aux ${faction}`, `Choix exclusif avec « ${name} »`.
- `completeWithPrereqs(id, progress, tasksById): Progress` — adds `id` and, recursively, every requirement with status containing `'complete'`.
- `uncomplete(id, progress, tasks): Progress` — removes `id` and every completed task that (transitively) requires it. **RF3**
- `mapScores(tasks, progress, tasksById): Array<{map: string, count: number, tasks: Task[]}>` — sorted desc by score; score = non-optional objectives of available tasks whose `maps` (or task `map`) include the map, +2 if all of a task's non-optional objectives are on that map; tie → more tasks unlocked by completing them.
- `firNeeds(tasks, progress): Array<{item:{id,name,shortName}, count:number, tasks:string[], urgent:boolean}>` — from objectives with `foundInRaid: true` of non-done tasks, summed per item; `urgent` if any source task is available; sorted urgent first then name.
- `toBring(tasksOnMap): string[]` — key names from `requiredKeys` and item names from `plantItem`/`mark`/`giveItem`-type objectives without `foundInRaid`.

- [ ] **Step 1: Write `data/demo.json`** with `{tasks:[...], maps:[...]}`: 2 maps (`customs`, `woods`), ~8 tasks covering: chain A→B→C, a level-15 task, a BEAR-only task, an exclusive pair (X requires Y with status `["failed"]`), a FIR item objective (2 tasks needing the same item), a key requirement.
- [ ] **Step 2: Write failing tests** against demo.json:
  - `C blocked with reason "Terminer « B » d'abord"`; level task blocked `Niveau 15 requis` at level 10, available at 15.
  - BEAR task blocked for USEC with `Réservée aux BEAR`.
  - **RF4**: X → `{state:'exclusive', reason:'Choix exclusif avec « Y »'}` while Y not done.
  - `completeWithPrereqs('C')` → completed contains A, B, C.
  - **RF3**: after completing C, `uncomplete('A')` removes A, B and C.
  - `mapScores` puts `customs` first for the fixture and lists its tasks.
  - `firNeeds` sums the shared item to the combined count and marks it urgent.
- [ ] **Step 3:** `npm test` → FAIL.
- [ ] **Step 4:** Implement `js/quests.js` (port availability rules from tarkov-dev `selectQuestsWithActive`; trader requirements never block).
- [ ] **Step 5:** `npm test` → PASS. Commit `feat: quest availability, cascade, map scoring, FIR list`.

### Task 3: API client with cache

**Files:** Create `js/api.js`, `tests/api.test.js`.

**Interfaces — Produces:**
- `TASKS_QUERY(gameMode): string`, `MAPS_QUERY(gameMode): string` — `tasks(lang: fr, gameMode: ${gameMode}) {…fields of Task 2 shape…}`; `maps(lang: fr, gameMode: …) { id name normalizedName extracts { id name faction position{x y z} switches{name} } transits { description position{x y z} } spawns { position{x y z} sides categories } }`. Use GraphQL inline fragments for objective subtypes (`... on TaskObjectiveItem { count foundInRaid items{id name shortName} }`, `... on TaskObjectiveBasic { zones { map{normalizedName} position{x y z} } requiredKeys{name} }`, `... on TaskObjectiveMark { markerItem{name} zones{…} }`, etc.).
- `loadData({gameMode, fetchFn = fetch, storage = localStorage, now = Date.now()}): Promise<{tasks, maps, fetchedAt:number, stale:boolean}>` — fresh cache (< 6 h, same gameMode) → no fetch; otherwise fetch, on success cache under `eft-assistant:data:${gameMode}`; on failure return cache with `stale:true`; no cache → throw `Error('API injoignable')`.

- [ ] **Step 1: Failing tests** with a fake `fetchFn` and Map storage: fresh cache skips fetch (fetch spy count 0); expired cache refetches; fetch rejects + cache → `stale:true`; **RF5** fetch rejects + no cache → throws `'API injoignable'`; GraphQL `errors` with partial `data` is still accepted if `data.tasks` exists.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5: Live check** (browser devtools on any page): paste a `fetch` of `TASKS_QUERY('regular')` and confirm the response has no `errors` for unknown fields; fix field names if needed. Commit `feat: tarkov.dev API client with cache`.

### Task 4: Geometry

**Files:** Create `js/geo.js`, copy `data/maps.json` from tarkov-dev, `tests/geo.test.js`.

**Interfaces — Produces:**
- `mapConfig(normalizedName): object` — first entry of `maps.json[n].maps` with `projection === 'interactive'`.
- `toLatLng(pos:{x,z}): [lat, lng]` — `[pos.z, pos.x]` (tarkov-dev `pos()`); the CRS does the rest.
- `rotate([lat,lng], deg): [lat,lng]` — pure port of `applyRotation`.
- `crsFor(cfg, L)` — returns the `L.CRS` exactly as tarkov-dev `getCRS`.
- `boundsFor(cfg): [[lat,lng],[lat,lng]]` — as `getBounds`.
- `findMap(pos, candidates: string[]): string|null` — first map whose `bounds` contain `(x,z)` (bounds are `[[x1,z1],[x2,z2]]`, either order). **RF2**: returns `null` if none.
- `floorFor(y, cfg): string|null` — name of the first layer whose `extents[].height` contains `y`; `null` = ground level.

- [ ] **Step 1: Failing tests:** `rotate([1,0],180)` ≈ `[-0, -1]` within 1e-9 (match tarkov-dev's (lat,lng) handling: input lng=x); `findMap({x:0,z:0}, ['customs','woods'])` returns the map whose bounds contain it per maps.json; `findMap({x:99999,z:99999}, …)` → `null`; `floorFor` on streets-of-tarkov with y=12 → `'2nd Floor'`, y=0 → `null`.
- [ ] **Step 2–4:** FAIL → implement → PASS. Commit `feat: map geometry helpers`.

### Task 5: Screenshot parsing and folder watcher

**Files:** Create `js/screenshot.js`, `tests/screenshot.test.js`.

**Interfaces — Produces:**
- `parseScreenshotName(name): {date: string, x:number, y:number, z:number, yaw:number} | null` — regex on `_(x), (y), (z)_(qx), (qy), (qz), (qw)_`; `yaw` in degrees = heading from quaternion (`atan2(2(qw*qy + qx*qz), 1 - 2(qy²+qx²))` → degrees, normalized 0–360).
- `class FolderWatcher { constructor(onShot: (parsed, fileName) => void); async pick(): Promise<void>; async resume(): Promise<boolean>; stop(): void }` — `pick` uses `showDirectoryPicker({id:'eft-shots', mode:'read'})` and stores the handle in IndexedDB; `resume` reloads it and calls `requestPermission` only from a user gesture (returns `false` if not granted); polling every 1500 ms reports only files newer than the newest seen at start.
- `isWatchSupported(): boolean` — `'showDirectoryPicker' in window`.

- [ ] **Step 1: Failing tests (RF1):**
  - `2026-12-05[10-12]_123.45, 2.10, -67.89_0.0, 0.70711, 0.0, 0.70711_12.34 (0).png` → x 123.45, y 2.1, z -67.89, yaw ≈ 90.
  - same with ` (1).jpg` suffix parses.
  - `-5.0, -1.2, -3.3` all negative parses.
  - `Capture d'écran 2026.png` → `null`.
- [ ] **Step 2–4:** FAIL → implement → PASS. Commit `feat: screenshot filename parser and folder watcher`.

### Task 6: App shell and list views

**Files:** Create `index.html`, `styles.css`, `js/app.js`, `js/views/raid.js`, `js/views/quests.js`, `js/views/fir.js`, `js/views/settings.js`.

**Interfaces — Consumes:** Tasks 1–3. **Produces:** each view exports `render(root: HTMLElement, ctx)` where `ctx = {data, progress, setProgress(p), go(hash, params?)}`; `app.js` re-renders the active view after `setProgress`.

Requirements per view (spec §5):
- **raid**: map chips with counts (top = « Suggérée »), selected map's tasks with objective descriptions, « À emporter » list, « Ouvrir la carte » → `go('#carte', {map})`.
- **quetes**: filters Disponibles/Bloquées/Exclusives/Terminées + trader select + search; card per task with state reason, objectives, wiki link (`<a href target=_blank rel=noopener>`), buttons « Terminée » (`completeWithPrereqs`) / « Annuler » (`uncomplete`).
- **fir**: table from `firNeeds`, urgent rows first, badge « FIR ».
- **reglages**: level (number 1–79), faction, mode (PvP/PvE → refetch), export (textarea + « Copier »), import (textarea + « Importer », shows « Code invalide » on error), data date, screenshot folder button (Task 7 wires it).
- All API strings set via `textContent` (never `innerHTML` with data).
- `#demo` in the URL loads `data/demo.json` instead of the API.

- [ ] **Step 1:** Implement shell + views.
- [ ] **Step 2: Verify** with `python3 -m http.server 8000` and Playwright (or a browser) at `http://localhost:8000/#demo` at 360×780 and 1440×900: every tab renders, marking C done checks A and B, « Annuler » on A clears all three, export→import restores state, no console errors.
- [ ] **Step 3:** Commit `feat: app shell and quest views`.

### Task 7: Map view with extracts and position

**Files:** Create `js/views/map.js`; modify `js/app.js`, `js/views/settings.js`.

**Interfaces — Consumes:** `crsFor`, `boundsFor`, `mapConfig`, `findMap`, `floorFor` (Task 4); `FolderWatcher`, `parseScreenshotName` (Task 5); `questState` (Task 2).

Requirements:
- Map selector; Leaflet map with `crsFor(cfg)`; SVG fetched from `cfg.svgPath`, added via `L.svgOverlay(svg, boundsFor(cfg))`; base layer = group id `cfg.svgLayer`, other floors toggled by a floor selector (port class handling from tarkov-dev lines ~915–1020).
- Layer toggles: Sorties PMC (green), Sorties Scav (blue), Partagées (yellow, `faction === 'shared'`), Objectifs de mes quêtes (zones of available tasks), Spawns (off by default).
- Extract popup + list under the map: name, faction, conditions from `switches` names; sorted by name.
- « Me localiser »: `isWatchSupported()` → `pick()`/`resume()`; else drop zone + paste field. On a shot: `findMap` across all maps (current first); **RF2** null → toast « Position hors carte »; else switch map, place arrow marker rotated by `yaw`, select floor via `floorFor`, show capture time.
- Settings tab button « Dossier de captures » calls the same watcher.

- [ ] **Step 1:** Implement.
- [ ] **Step 2: Verify** at `/#demo` then live data: open Customs, Woods, Interchange; extracts appear inside the map outline; paste the RF1 sample name with coordinates of a known extract (take `position` of an extract from the API) and confirm the arrow lands on that extract's marker on each of the three maps.
- [ ] **Step 3:** Commit `feat: interactive map with extracts and screenshot positioning`.

### Task 8: README and deploy

**Files:** Create `README.md` (French: what it is, how to use « Me localiser » — Impr. écran in game, Chrome/Edge, choose `Documents\Escape from Tarkov\Screenshots`; how to transfer progress; credits).

- [ ] **Step 1:** Write README; `npm test` → all PASS.
- [ ] **Step 2:** Push `main` to `Alkyzer/eft-assistant`; enable Pages (Settings → Pages → Deploy from branch `main` / root) via `gh api -X POST repos/Alkyzer/eft-assistant/pages -f source[branch]=main -f source[path]=/` if permitted, else instruct Arthur.
- [ ] **Step 3: Verify** `https://alkyzer.github.io/eft-assistant/` loads live data (not `#demo`) on desktop and at 360 px.
- [ ] **Step 4:** Commit any fixes; final whole-branch review.
