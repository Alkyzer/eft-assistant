import test from 'node:test';
import assert from 'node:assert/strict';
import { convertJsonData, loadFromJson, JSON_BASE } from '../js/jsonsource.js';
import { sanitizeData } from '../js/api.js';
import { questState, mapScores, firNeeds, toBring, completeWithPrereqs, uncomplete } from '../js/quests.js';
import { buildEndpoints, addCustomsLayers } from './fixtures/json-endpoints.js';

const conv = () => convertJsonData(buildEndpoints());
const task = (d, id) => d.tasks.find(t => t.id === id);

test('json: task French name and trader from traders_fr', () => {
  const d = conv();
  const t = task(d, '596a204686f774576d4c95de');
  assert.equal(t.name, 'Normes sanitaires - Partie 2');
  assert.deepEqual(t.trader, { id: '54cb57776803fa99248b456e', name: 'La Toubib' });
  assert.equal(task(d, '59c93e8e86f7742a406989c4').trader.name, 'Skier');
  assert.equal(t.minPlayerLevel, 8);
  assert.equal(t.factionName, 'Any');
  assert.equal(t.experience, 4500);
  assert.equal(t.kappaRequired, false);
  assert.ok(t.wikiLink.startsWith('https://'));
  assert.equal(t.map, null);
});

test('json: requirements resolved (names, failed status, trader level)', () => {
  const d = conv();
  assert.deepEqual(task(d, '596a204686f774576d4c95de').taskRequirements,
    [{ task: { id: '59689ee586f7740d1570bbd5', name: 'Sanitary Standards' }, status: ['complete'] }]);
  assert.deepEqual(task(d, '59c93e8e86f7742a406989c4').taskRequirements,
    [{ task: { id: '597a0f5686f774273b74f676', name: 'Chimie - Partie 4' }, status: ['failed'] }]);
  assert.deepEqual(task(d, '597a0e5786f77426d66c0636').taskRequirements[0].status, ['complete', 'active']);
  assert.deepEqual(task(d, '597a0e5786f77426d66c0636').traderRequirements,
    [{ trader: { id: '5c0647fdd443bc2504c2d371', name: 'Jaeger' }, requirementType: 'loyaltyLevel', compareMethod: '>=', value: 2 }]);
});

test('json: unknown required task becomes null and is dropped by sanitizeData', () => {
  const ep = buildEndpoints();
  ep.tasks.data.tasks['596a204686f774576d4c95de'].taskRequirements = [{ task: 'nope', status: ['complete'] }];
  const d = sanitizeData(convertJsonData(ep));
  assert.deepEqual(task(d, '596a204686f774576d4c95de').taskRequirements, []);
});

test('json: FIR give/find items with French names, objective description, maps', () => {
  const d = conv();
  const [find, give] = task(d, '596a204686f774576d4c95de').objectives;
  assert.equal(give.type, 'giveItem');
  assert.equal(give.foundInRaid, true);
  assert.equal(give.count, 2);
  assert.deepEqual(give.items, [{ id: '590a3efd86f77437d351a25b', name: 'Analyseur de gaz', shortName: 'Analys.Gaz' }]);
  assert.equal(find.type, 'findItem');
  assert.equal(typeof give.description, 'string');
  assert.notEqual(give.description, give.id); // traduit via tasks_fr
  assert.deepEqual(find.maps, []);
});

test('json: keys, quest items, marker, zones and map ids → normalizedName', () => {
  const d = conv();
  const sp2 = task(d, '5a68663e86f774501078f78a');
  assert.equal(sp2.name, 'Soins privés - Partie 2');
  assert.deepEqual(sp2.map, { normalizedName: 'shoreline' });
  const fq = sp2.objectives[0];
  assert.deepEqual(fq.maps, [{ normalizedName: 'shoreline' }]);
  assert.deepEqual(fq.requiredKeys, [[{ name: 'Clé de la chambre 306 aile ouest de la station thermale' }]]);
  assert.ok(fq.questItem && typeof fq.questItem.name === 'string');
  const mark = task(d, '6a764462e432ba0a190a7fe9').objectives[0];
  assert.deepEqual(mark.markerItem, { name: 'Balise MS2000' });
  assert.equal(mark.items, undefined); // comme GraphQL (TaskObjectiveMark)
  const plant = task(d, '59689ee586f7740d1570bbd5').objectives[1];
  assert.deepEqual(plant.zones, [{ map: { normalizedName: 'factory' }, position: { x: 27.72, y: 4.55, z: -31.87 } }]);
  assert.equal(task(d, '59689ee586f7740d1570bbd5').objectives[2].optional, true);
});

test('json: finish rewards (items, standing, offerUnlock) resolved', () => {
  const d = conv();
  const r = task(d, '5a68663e86f774501078f78a').finishRewards;
  assert.deepEqual(r.items[0], { count: 165000, item: { name: 'Roubles' } });
  assert.deepEqual(r.offerUnlock, [{ trader: { id: '54cb57776803fa99248b456e', name: 'La Toubib' }, level: 2, item: { name: 'Injecteur de stimulant régénérant Propital' } }]);
  assert.deepEqual(task(d, '596a204686f774576d4c95de').finishRewards.traderStanding, [{ trader: { id: '54cb57776803fa99248b456e', name: 'La Toubib' }, standing: 0.03 }]);
});

test('json: Customs map in French with extracts, switches and paid extract', () => {
  const d = conv();
  const m = d.maps.find(x => x.normalizedName === 'customs');
  assert.equal(m.name, 'Douanes');
  assert.equal(m.id, '56f40101d2720b2a4d8b45d6');
  assert.equal(m.extracts.length, 5);
  const cross = m.extracts.find(e => e.name === 'Carrefour');
  assert.equal(cross.faction, 'pmc');
  assert.deepEqual(cross.position, { x: -336.33, y: 2.19, z: -86.39 });
  assert.deepEqual(cross.switches, [{ name: "Interrupteur d'alimentation ZB-013" }]);
  assert.equal(cross.transferItem, null);
  const paid = m.extracts.find(e => e.transferItem);
  assert.equal(paid.transferItem.count, 20000);
  assert.deepEqual(paid.transferItem.item, { id: '5449016a4bdc2d6f028b456f', name: 'Roubles', shortName: 'Roubles' });
  assert.deepEqual(m.transits.map(t => t.description), ['Transit vers la base militaire', "Transit vers l'usine"]);
  assert.equal(m.spawns.length, 3);
  assert.deepEqual(Object.keys(m.spawns[0]).sort(), ['categories', 'position', 'sides']);
  assert.equal(d.maps.find(x => x.normalizedName === 'shoreline').name, 'Littoral');
});

test('json: translation falls back to en, then to the key', () => {
  const ep = buildEndpoints();
  delete ep.tasks_fr.data['596a204686f774576d4c95de name'];
  ep.tasks_en.data['596a204686f774576d4c95de name'] = 'Sanitary Standards - Part 2';
  delete ep.maps_fr.data['56f40101d2720b2a4d8b45d6 Name'];
  const d = convertJsonData(ep);
  assert.equal(task(d, '596a204686f774576d4c95de').name, 'Sanitary Standards - Part 2');
  assert.equal(d.maps.find(x => x.normalizedName === 'customs').name, '56f40101d2720b2a4d8b45d6 Name');
});

test('json: quest functions run over the converted fixture', () => {
  const d = sanitizeData(conv());
  const byId = new Map(d.tasks.map(t => [t.id, t]));
  const progress = { completed: [], settings: { level: 15, faction: 'USEC' } };
  for (const t of d.tasks) assert.ok(questState(t, progress, byId).state);
  assert.equal(questState(task(d, '59689ee586f7740d1570bbd5'), progress, byId).state, 'available');
  assert.equal(questState(task(d, '596a204686f774576d4c95de'), progress, byId).state, 'blocked');
  assert.equal(questState(task(d, '59c93e8e86f7742a406989c4'), progress, byId).state, 'exclusive');
  const scores = mapScores(d.tasks, progress, byId);
  assert.ok(scores.some(s => s.map === 'customs'));
  const fir = firNeeds(d.tasks, progress);
  assert.ok(fir.some(f => f.item.name === 'Analyseur de gaz'));
  const bring = toBring(d.tasks, 'shoreline');
  assert.ok(bring.includes('Clé de la chambre 306 aile ouest de la station thermale'));
  assert.ok(toBring(d.tasks, 'lighthouse').includes('Balise MS2000'));
  const p2 = completeWithPrereqs('596a204686f774576d4c95de', progress, byId);
  assert.ok(p2.completed.includes('59689ee586f7740d1570bbd5'));
  assert.deepEqual(uncomplete('59689ee586f7740d1570bbd5', p2, d.tasks).completed, []);
});

test('loadFromJson: fetches every part under the gameMode and converts', async () => {
  const ep = buildEndpoints();
  const urls = [];
  const fetchFn = async (url, opts) => {
    urls.push(url);
    assert.ok(opts.signal === undefined || opts.signal instanceof AbortSignal);
    const k = url.slice(`${JSON_BASE}pve/`.length);
    return k in ep ? { ok: true, status: 200, json: async () => ep[k] } : { ok: false, status: 404, json: async () => ({}) };
  };
  const d = await loadFromJson({ gameMode: 'pve', fetchFn });
  assert.ok(urls.every(u => u.startsWith('https://json.tarkov.dev/pve/')));
  assert.ok(urls.includes('https://json.tarkov.dev/pve/items_fr'));
  assert.ok(!urls.includes('https://json.tarkov.dev/pve/items_en'));
  assert.equal(task(d, '596a204686f774576d4c95de').name, 'Normes sanitaires - Partie 2');
});

test('loadFromJson: optional dictionaries may fail, required parts may not', async () => {
  const ep = buildEndpoints();
  const mk = failing => async url => {
    const k = url.split('/').pop();
    if (failing.includes(k)) throw new TypeError('network');
    return { ok: true, status: 200, json: async () => ep[k] };
  };
  const d = await loadFromJson({ gameMode: 'regular', fetchFn: mk(['tasks_en', 'items_fr', 'traders_fr']) });
  assert.equal(task(d, '596a204686f774576d4c95de').trader.name, '54cb57776803fa99248b456e Nickname');
  await assert.rejects(loadFromJson({ gameMode: 'regular', fetchFn: mk(['maps']) }));
});

// ---- calques de carte (fixture réel json-customs-layers.json) ----------------------
const layered = () => convertJsonData(addCustomsLayers(buildEndpoints())).maps.find(m => m.normalizedName === 'customs');

test('json layers: locks with French key name, lock type and power', () => {
  const m = layered();
  assert.equal(m.locks.length, 3);
  const cp = m.locks[0];
  assert.deepEqual(cp, {
    lockType: 'door', needsPower: false, position: { x: 577.73, y: 0.79, z: 4.09 },
    key: { id: '5913915886f774123603c392', name: 'Clé du poste de contrôle militaire des douanes', shortName: 'Poste contrôle' },
  });
  assert.equal(m.locks[2].lockType, 'trunk');
  assert.equal(m.locks[2].key.name, 'Clé des engins de chantier');
});

test('json layers: transits in French with destination map', () => {
  const m = layered();
  assert.deepEqual(m.transits[0], {
    description: 'Transit vers la base militaire', map: { normalizedName: 'reserve' },
    position: { x: 650.64, y: 1.59, z: 124.94 },
  });
  assert.deepEqual(m.transits[1].map, { normalizedName: 'factory' });
});

test('json layers: bosses (Reshala 60 %, French zones, positions, escort)', () => {
  const m = layered();
  const r = m.bosses[0];
  assert.deepEqual(r.boss, { name: 'Reshala', normalizedName: 'reshala' });
  assert.equal(r.spawnChance, 0.6);
  assert.deepEqual(r.spawnLocations.map(l => l.name), ['Dortoirs', 'Nouvelle station-service', 'Forteresse']);
  assert.equal(r.spawnLocations[0].chance, 0.33);
  assert.deepEqual(r.spawnLocations[0].positions, []);
  assert.equal(r.spawnLocations[2].positions.length, 2);
  assert.deepEqual(r.escorts, [{
    boss: { name: 'Garde de Reshala', normalizedName: 'reshala-guard' },
    amount: [{ count: 2, chance: 0.25 }, { count: 3, chance: 0.25 }, { count: 4, chance: 0.5 }],
  }]);
  assert.deepEqual(m.bosses[1].boss, { name: 'Partisan', normalizedName: 'partisan' });
  assert.deepEqual(m.bosses[1].spawnLocations, []);
});

test('json layers: hazards, levers and stationary weapons in French', () => {
  const m = layered();
  assert.deepEqual(m.hazards.map(x => [x.hazardType, x.name]),
    [['minefield', 'Mine terrestre'], ['minefield', 'Mine terrestre'], ['sniper', 'Sniper']]);
  assert.deepEqual(m.hazards[0].position, { x: 51.1, y: -8.6, z: 187.3 });
  assert.deepEqual(m.switches.map(x => x.name), ["Interrupteur d'alimentation ZB-013"]);
  assert.deepEqual(m.switches[0].position, { x: 352.230316, y: 2.61458874, z: -40.8052826 });
  assert.deepEqual(m.stationaryWeapons.map(x => x.stationaryWeapon.shortName), ['NSV "Utyos"', 'AGS-30']);
  assert.equal(m.stationaryWeapons[1].stationaryWeapon.name, 'Lance-grenades automatique AGS-30 30 x 29 mm');
  assert.deepEqual(m.stationaryWeapons[1].position, { x: 192.51, y: 8.6, z: -100.2 });
});

test('json layers: missing dictionaries and maps without layers give empty arrays (RF5)', () => {
  const ep = addCustomsLayers(buildEndpoints());
  delete ep.maps.data.mobs;
  delete ep.maps.data.stationaryWeapons;
  ep.items_fr = { data: {} };
  const m = convertJsonData(ep).maps.find(x => x.normalizedName === 'customs');
  assert.equal(m.bosses[0].boss.name, 'Reshala'); // nom de mob traduit directement (maps_fr)
  assert.equal(m.locks[0].key.name, '5913915886f774123603c392');
  assert.equal(m.stationaryWeapons[1].stationaryWeapon.shortName, 'AGS-30');
  const woods = convertJsonData(ep).maps.find(x => x.normalizedName === 'woods');
  for (const k of ['locks', 'transits', 'bosses', 'hazards', 'switches', 'stationaryWeapons']) assert.deepEqual(woods[k], [], k);
});
