import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  factionLabel, extractConditions, paymentLabel, sortedExtracts, floorLabel, scaledBounds,
  interactiveMaps, questZones, screenAngle, scopeCss,
} from '../js/views/map.js';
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
