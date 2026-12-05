import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  factionLabel, extractConditions, paymentLabel, sortedExtracts, floorLabel, scaledBounds,
  interactiveMaps, questZones, screenAngle, scopeCss,
  pct, bossLabel, escortLabel, lockTypeLabel, hazardLabel, layerItems, layerCounts, bossList,
  DEFAULT_TOGGLES, loadToggles, saveToggles, offFloor, LAYERS,
} from '../js/views/map.js';
import { convertJsonData } from '../js/jsonsource.js';
import { buildEndpoints, addCustomsLayers } from './fixtures/json-endpoints.js';
import {
  resolveShot, shotTime, baseName, MSG_OFF_MAP, MSG_UNRECOGNIZED,
  initLocator, loadMapsJson, setOpenMap, getOpenMap, submitName,
} from '../js/locator.js';
import { parseScreenshotName } from '../js/screenshot.js';

const maps = JSON.parse(readFileSync(new URL('../data/maps.json', import.meta.url), 'utf8'));
const demo = JSON.parse(readFileSync(new URL('../data/demo.json', import.meta.url), 'utf8'));
const tasksById = new Map(demo.tasks.map(t => [t.id, t]));
const progress = { completed: [], settings: { level: 1, faction: 'USEC', gameMode: 'regular' } };

test('sorties : libellé de faction, conditions des leviers, tri par nom', () => {
  assert.equal(factionLabel('pmc'), 'PMC');
  assert.equal(factionLabel('scav'), 'Scav');
  assert.equal(factionLabel('shared'), 'Partagée');
  assert.deepEqual(extractConditions({ switches: [{ name: 'Générateur' }] }), ['Levier : Générateur']);
  assert.deepEqual(extractConditions({}), []);
  assert.deepEqual(sortedExtracts([{ name: 'Zèbre' }, { name: 'Éclair' }, { name: 'Abri' }]).map(e => e.name),
    ['Abri', 'Éclair', 'Zèbre']);
});

test('étages en français', () => {
  assert.equal(floorLabel(null), 'Rez-de-chaussée');
  assert.equal(floorLabel('2nd Floor'), '2e étage');
  assert.equal(floorLabel('1st Floor'), '1er étage');
  assert.equal(floorLabel('Underground'), 'Sous-sol');
  assert.equal(floorLabel('Mystère'), 'Mystère');
});

test('scaledBounds reproduit getScaledBounds de tarkov-dev', () => {
  // centre (0,0), largeur 20, hauteur 10, × 1,5 → [[lat,lng],[lat,lng]]
  assert.deepEqual(scaledBounds([[-10, -5], [10, 5]], 1.5), [[-7.5, -15], [7.5, 15]]);
});

test('interactiveMaps : seulement les cartes calées, sans doublon, triées', () => {
  const list = interactiveMaps([...demo.maps, { normalizedName: 'nulle-part', name: 'Ailleurs' }, demo.maps[0]], maps);
  assert.deepEqual(list.map(m => m.id).sort(), ['customs', 'woods']);
  assert.deepEqual(list.map(m => m.name), [...list.map(m => m.name)].sort((a, b) => a.localeCompare(b, 'fr')));
});

test('questZones : zones des quêtes disponibles sur la carte, pas des quêtes bloquées ou terminées', () => {
  const zones = questZones(demo.tasks, 'customs', progress, tasksById);
  assert.ok(zones.length > 0);
  const names = zones.map(z => z.task.name);
  assert.ok(names.includes('Premiers pas'));
  const done = { ...progress, completed: ['t-a'] };
  assert.ok(!questZones(demo.tasks, 'customs', done, tasksById).some(z => z.task.id === 't-a'));
  assert.ok(questZones(demo.tasks, 'woods', progress, tasksById).every(z => z.position));
});

test('screenAngle : 0 = haut, 90 = droite, 180 = bas', () => {
  assert.equal(screenAngle({ x: 0, y: 0 }, { x: 0, y: -1 }), 0);
  assert.equal(screenAngle({ x: 0, y: 0 }, { x: 1, y: 0 }), 90);
  assert.equal(screenAngle({ x: 0, y: 0 }, { x: 0, y: 1 }), 180);
});

test('scopeCss limite les règles du SVG au fond de carte', () => {
  assert.equal(scopeCss('.a { fill:red }\n .b, .c{x:1}').replace(/\s+/g, ' ').trim(),
    '.eft-map-svg .a { fill:red } .eft-map-svg .b, .eft-map-svg .c {x:1}');
  assert.equal(scopeCss('@import url(x); .a{}'), '');
});

test('resolveShot : RF1 nom illisible, RF2 hors carte, carte ouverte essayée d’abord', () => {
  assert.deepEqual(resolveShot(parseScreenshotName('IMG_0001.png'), 'customs', ['customs'], maps), { error: MSG_UNRECOGNIZED });
  assert.equal(MSG_UNRECOGNIZED, 'Nom de capture non reconnu');
  assert.equal(MSG_OFF_MAP, 'Position hors carte');
  const far = parseScreenshotName('2026-12-05[10-12]_9999.0, 2.0, 9999.0_0.0, 0.0, 0.0, 1.0_1.0 (0).png');
  assert.deepEqual(resolveShot(far, 'customs', ['customs', 'woods'], maps), { error: MSG_OFF_MAP });
  // (100, -100) est dans Customs ET Woods : la carte ouverte gagne.
  const both = parseScreenshotName('2026-12-05[10-12]_100.0, 2.0, -100.0_0.0, 0.0, 0.0, 1.0_1.0 (0).png');
  assert.deepEqual(resolveShot(both, 'woods', ['customs', 'woods'], maps), { map: 'woods' });
  assert.deepEqual(resolveShot(both, 'customs', ['customs', 'woods'], maps), { map: 'customs' });
  // Hors de la carte ouverte → une autre carte qui contient le point.
  const woodsOnly = parseScreenshotName('2026-12-05[10-12]_-600.0, 5.0, -700.0_0.0, 0.0, 0.0, 1.0_1.0 (0).png');
  assert.deepEqual(resolveShot(woodsOnly, 'customs', ['customs', 'woods'], maps), { map: 'woods' });
});

test('shotTime et baseName', () => {
  assert.equal(shotTime({ date: '2026-12-05 10:12' }), '10:12');
  assert.equal(shotTime({ date: null }, new Date(2026, 0, 1, 7, 5)), '07:05');
  assert.equal(baseName('C:\\Users\\a\\Documents\\Escape from Tarkov\\Screenshots\\x.png'), 'x.png');
  assert.equal(baseName('  "/home/a/y.png" '), 'y.png');
});

test('I5: a shot goes to the open map (setOpenMap) before the hook or API order', async () => {
  await loadMapsJson(async () => ({ ok: true, json: async () => maps }));
  const shown = [];
  initLocator({ toast: () => {}, currentMap: () => undefined, mapNames: () => ['customs', 'woods'], show: (m, p) => shown.push([m, p]) });
  const both = '2026-12-05[10-12]_100.0, 2.0, -100.0_0.0, 0.0, 0.0, 1.0_1.0 (0).png';
  setOpenMap('woods');
  assert.equal(getOpenMap(), 'woods');
  const pos = await submitName(both);
  assert.equal(pos.map, 'woods');
  setOpenMap('customs');
  assert.equal((await submitName(both)).map, 'customs');
  setOpenMap(undefined); // ignoré : garde la dernière carte
  assert.equal(getOpenMap(), 'customs');
  assert.equal(shown.length, 2);
});

test('I6: extract payment is shown with the currency or the item', () => {
  const rub = { id: '5449016a4bdc2d6f028b456f', name: 'Roubles' };
  assert.equal(paymentLabel({ count: 50000, item: rub }), '50\u00a0000 ₽');
  assert.equal(paymentLabel({ count: 1, item: { id: 'x', name: 'Bouteille de vodka' } }), '1 × Bouteille de vodka');
  assert.equal(paymentLabel(null), '');
  assert.deepEqual(extractConditions({ switches: [{ name: 'Levier' }], transferItem: { count: 5000, item: rub } }),
    ['Levier : Levier', 'Paiement : 5\u00a0000 ₽']);
  assert.deepEqual(extractConditions({ switches: null, transferItem: null }), []);
  const crossroads = demo.maps.find(m => m.normalizedName === 'customs').extracts.find(e => e.id === 'ex-c2');
  assert.deepEqual(extractConditions(crossroads), ['Paiement : 5\u00a0000 ₽']);
});

test('I6: maps query asks for the extract payment', async () => {
  const { MAPS_QUERY } = await import('../js/api.js');
  assert.match(MAPS_QUERY('regular'), /transferItem \{ count item \{ id name/);
});

// ---- calques de raid (Task 10) ----------------------------------------------------
const customsJson = () => convertJsonData(addCustomsLayers(buildEndpoints())).maps.find(m => m.normalizedName === 'customs');
const NB = '\u00a0';

test('calques : libellés boss, escorte, verrou, danger', () => {
  const m = customsJson();
  assert.equal(pct(0.6), `60${NB}%`);
  assert.equal(pct(0.333), `33${NB}%`);
  assert.equal(bossLabel(m.bosses[0]), `Reshala · 60${NB}%`);
  assert.equal(escortLabel(m.bosses[0]), 'Escorte : 2 à 4 × Garde de Reshala');
  assert.equal(escortLabel(m.bosses[1]), '');
  assert.equal(escortLabel({ escorts: [{ boss: { name: 'Garde' }, amount: [{ count: 1, chance: 1 }] }] }), 'Escorte : 1 × Garde');
  assert.equal(escortLabel({ escorts: [{ boss: { name: 'Garde' }, amount: null }] }), 'Escorte : Garde');
  assert.equal(lockTypeLabel('door'), 'porte');
  assert.equal(lockTypeLabel('trunk'), 'coffre');
  assert.equal(lockTypeLabel('container'), 'serrure');
  assert.equal(hazardLabel({ hazardType: 'minefield', name: 'Mine terrestre' }), 'Mine terrestre');
  assert.equal(hazardLabel({ hazardType: 'sniper', name: null }), 'Tireur embusqué');
});

test('calques : éléments placés sur la carte (fixture Douanes)', () => {
  const it = layerItems(customsJson());
  assert.equal(it.locks.length, 3);
  assert.equal(it.locks[0].key.name, 'Clé du poste de contrôle militaire des douanes');
  assert.deepEqual(it.transits.map(t => t.description), ['Transit vers la base militaire', "Transit vers l'usine"]);
  assert.deepEqual(it.hazards.map(h => h.name), ['Mine terrestre', 'Mine terrestre', 'Sniper']);
  assert.deepEqual(it.switches.map(x => x.name), ["Interrupteur d'alimentation ZB-013"]);
  assert.deepEqual(it.weapons.map(w => w.shortName), ['NSV "Utyos"', 'AGS-30']);
  // Boss : un marqueur par position donnée (Forteresse en a 2), libellé « Reshala · 60 % » + zone.
  assert.equal(it.bosses.length, 2);
  assert.ok(it.bosses.every(b => b.label === `Reshala · 60${NB}%` && b.zone === `Forteresse (33${NB}%)`));
});

test('calques : au plus 3 marqueurs de boss par zone', () => {
  const p = i => ({ x: i, y: 0, z: i });
  const m = { bosses: [{ boss: { name: 'Tagilla' }, spawnChance: 0.3, escorts: [],
    spawnLocations: [{ name: 'Usine', chance: 1, positions: [p(1), p(2), p(3), p(4), p(5)] }, { name: 'Bureaux', chance: 0.5, positions: [p(9)] }] }] };
  const b = layerItems(m).bosses;
  assert.equal(b.filter(x => x.zone.startsWith('Usine')).length, 3);
  assert.equal(b.filter(x => x.zone.startsWith('Bureaux')).length, 1);
});

test('calques : liste des boss du panneau (avec ou sans position)', () => {
  const list = bossList(customsJson());
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], {
    label: `Reshala · 60${NB}%`,
    zones: `Dortoirs (33${NB}%), Nouvelle station-service (33${NB}%), Forteresse (33${NB}%)`,
    escort: 'Escorte : 2 à 4 × Garde de Reshala', placed: true,
  });
  assert.deepEqual(list[1], { label: `Partisan · 25${NB}%`, zones: '', escort: '', placed: false });
});

test('calques : compteurs', () => {
  const c = layerCounts(customsJson());
  assert.equal(c.locks, 3);
  assert.equal(c.transits, 2);
  assert.equal(c.bosses, 2);
  assert.equal(c.hazards, 3);
  assert.equal(c.switches, 1);
  assert.equal(c.weapons, 2);
  assert.equal(c.pmc + c.scav + c.shared, 5);
});

test('RF5 : une carte sans aucun calque (ou avec des null) ne plante pas', () => {
  for (const m of [undefined, null, {}, { name: 'Bois', locks: null, bosses: null, transits: null, hazards: null, switches: null, stationaryWeapons: null },
    { locks: [null, { lockType: 'door', key: null, position: null }, { lockType: 'door', key: null, position: { x: 1, y: 0, z: 1 } }],
      bosses: [null, { boss: null, spawnChance: null, spawnLocations: null, escorts: null }, { boss: { name: 'X' }, spawnLocations: [null, { name: 'Z', positions: [null] }] }],
      stationaryWeapons: [{ stationaryWeapon: null, position: { x: 0, y: 0, z: 0 } }], transits: [{ description: null, position: null }] }]) {
    const it = layerItems(m);
    for (const k of ['locks', 'transits', 'bosses', 'hazards', 'switches', 'weapons']) assert.ok(Array.isArray(it[k]), k);
    const c = layerCounts(m);
    assert.ok(Object.values(c).every(Number.isFinite));
    assert.ok(Array.isArray(bossList(m)));
  }
  const odd = layerItems({ locks: [{ lockType: 'door', key: null, position: { x: 1, y: 0, z: 1 } }], stationaryWeapons: [{ stationaryWeapon: null, position: { x: 0, y: 0, z: 0 } }] });
  assert.equal(odd.locks.length, 1);
  assert.equal(odd.weapons[0].shortName, 'Arme fixe');
  assert.deepEqual(layerCounts({}), { pmc: 0, scav: 0, shared: 0, transits: 0, locks: 0, bosses: 0, hazards: 0, switches: 0, weapons: 0 });
});

test('calques : défauts (RF5) et mémorisation par appareil', () => {
  assert.equal(DEFAULT_TOGGLES.transits, true);
  assert.equal(DEFAULT_TOGGLES.locks, true);
  for (const k of ['bosses', 'hazards', 'switches', 'weapons', 'spawns']) assert.equal(DEFAULT_TOGGLES[k], false, k);
  assert.deepEqual(LAYERS.map(([k]) => k).filter(k => !(k in DEFAULT_TOGGLES)), []);
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  assert.deepEqual(loadToggles(storage), DEFAULT_TOGGLES);
  saveToggles(storage, { ...DEFAULT_TOGGLES, bosses: true, locks: false });
  const t = loadToggles(storage);
  assert.equal(t.bosses, true);
  assert.equal(t.locks, false);
  assert.equal(t.transits, true);
  // Stockage illisible / indisponible / valeurs bizarres : défauts, jamais d'exception.
  store.set('eft-assistant:map-layers', '{pas du json');
  assert.deepEqual(loadToggles(storage), DEFAULT_TOGGLES);
  store.set('eft-assistant:map-layers', JSON.stringify({ bosses: 'oui', inconnu: true }));
  assert.deepEqual(loadToggles(storage), DEFAULT_TOGGLES);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
  assert.deepEqual(loadToggles(broken), DEFAULT_TOGGLES);
  assert.doesNotThrow(() => saveToggles(broken, DEFAULT_TOGGLES));
  assert.deepEqual(loadToggles(undefined), DEFAULT_TOGGLES);
});

test('calques : marqueurs hors de l’étage affiché estompés', () => {
  const cfg = { layers: [
    { name: '2nd Floor', svgLayer: 'Second_Floor', show: false, extents: [{ height: [3, 6] }] },
    { name: 'Base', svgLayer: 'Base', show: true, extents: [{ height: [-100, -5] }] },
  ] };
  const ground = { x: 0, y: 1, z: 0 }, up = { x: 0, y: 4, z: 0 }, low = { x: 0, y: -10, z: 0 };
  assert.equal(offFloor(ground, cfg, null), false);
  assert.equal(offFloor(up, cfg, null), true);
  assert.equal(offFloor(up, cfg, '2nd Floor'), false);
  assert.equal(offFloor(ground, cfg, '2nd Floor'), true);
  // Un calque « show » fait partie du fond : comme le rez-de-chaussée.
  assert.equal(offFloor(low, cfg, null), false);
  assert.equal(offFloor(ground, cfg, 'Base'), false);
  assert.equal(offFloor(ground, null, null), false);
  assert.equal(offFloor(ground, { layers: [] }, null), false);
  // Douanes réelle : dortoirs au 2e étage (étendue avec bornes).
  const customs = maps.find(x => x.normalizedName === 'customs').maps.find(c => c.projection === 'interactive');
  assert.equal(offFloor({ x: 200, y: 4, z: 150 }, customs, '2nd Floor'), false);
  assert.equal(offFloor({ x: 200, y: 4, z: 150 }, customs, null), true);
});

test('demo : Douanes a quelques éléments de chaque calque', () => {
  const c = layerCounts(demo.maps.find(m => m.normalizedName === 'customs'));
  for (const k of ['transits', 'locks', 'bosses', 'hazards', 'switches', 'weapons']) assert.ok(c[k] > 0, k);
  assert.ok(bossList(demo.maps.find(m => m.normalizedName === 'customs')).some(b => !b.placed));
});

test('maps query asks for every raid layer', async () => {
  const { MAPS_QUERY } = await import('../js/api.js');
  const q = MAPS_QUERY('regular').replace(/\s+/g, ' ');
  assert.match(q, /locks \{ lockType key \{ id name shortName \} needsPower position \{ x y z \} \}/);
  assert.match(q, /transits \{ description map \{ normalizedName \} position \{ x y z \} \}/);
  assert.match(q, /bosses \{ boss \{ name normalizedName \} spawnChance spawnLocations \{ name chance \} escorts \{ boss \{ name normalizedName \} amount \{ count chance \} \} \}/);
  assert.match(q, /hazards \{ hazardType name position \{ x y z \} \}/);
  assert.match(q, /switches \{ name position \{ x y z \} \}/);
  assert.match(q, /stationaryWeapons \{ stationaryWeapon \{ name shortName \} position \{ x y z \} \}/);
});
