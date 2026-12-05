import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyOverlay, loadOverlay, loadVendoredOverlay, loadRemoteOverlay, isNewerOverlay, OVERLAY_URL } from '../js/overlay.js';
import { convertJsonData } from '../js/jsonsource.js';
import { buildEndpoints } from './fixtures/json-endpoints.js';
import { questState, mapScores, firNeeds } from '../js/quests.js';
import { defaultProgress } from '../js/progress.js';

const vendored = JSON.parse(readFileSync(new URL('../data/overlay.json', import.meta.url), 'utf8'));
const demo = JSON.parse(readFileSync(new URL('../data/demo.json', import.meta.url), 'utf8'));
const conv = () => convertJsonData(buildEndpoints());
const task = (d, id) => d.tasks.find(t => t.id === id);

const PRAPOR = '54cb50c76803fa8b248b4571';
const THERAPIST = '54cb57776803fa99248b456e';
const meta = generated => ({ $meta: { version: 'x', generated } });

test('overlay: traderRequirements corrected when task ids match (French trader name, id kept)', () => {
  const d = conv();
  const overlay = { ...meta('2026-01-01T00:00:00Z'), tasks: {
    '59689ee586f7740d1570bbd5': { traderRequirements: [{ id: 'overlay.x', requirementType: 'level', compareMethod: '>=', trader: { id: THERAPIST, name: 'Therapist' }, value: 2 }] },
  } };
  const out = applyOverlay(d, overlay);
  assert.deepEqual(task(out, '59689ee586f7740d1570bbd5').traderRequirements,
    [{ trader: { id: THERAPIST, name: 'La Toubib' }, requirementType: 'loyaltyLevel', compareMethod: '>=', value: 2 }]);
  // Les autres quêtes ne bougent pas.
  assert.deepEqual(task(out, '5a68663e86f774501078f78a'), task(d, '5a68663e86f774501078f78a'));
});

test('overlay: pure (inputs untouched), other data fields kept', () => {
  const d = { ...conv(), fetchedAt: 123, source: 'json' };
  const before = structuredClone(d);
  const ov = structuredClone(vendored);
  const out = applyOverlay(d, ov);
  assert.deepEqual(d, before);
  assert.deepEqual(ov, vendored);
  assert.equal(out.fetchedAt, 123);
  assert.equal(out.source, 'json');
  assert.equal(out.maps, d.maps);
});

test('overlay: no overlay or invalid overlay → data unchanged', () => {
  const d = conv();
  assert.deepEqual(applyOverlay(d, null).tasks, d.tasks);
  assert.deepEqual(applyOverlay(d, { tasks: 'x' }).tasks, d.tasks);
});

test('overlay: disabled task removed, and dropped from other tasks\' prerequisites', () => {
  const d = conv();
  assert.ok(task(d, '596a204686f774576d4c95de').taskRequirements.some(r => r.task.id === '59689ee586f7740d1570bbd5'));
  const out = applyOverlay(d, { tasks: { '59689ee586f7740d1570bbd5': { disabled: true } } });
  assert.equal(task(out, '59689ee586f7740d1570bbd5'), undefined);
  assert.equal(out.tasks.length, d.tasks.length - 1);
  assert.ok(!task(out, '596a204686f774576d4c95de').taskRequirements.some(r => r.task.id === '59689ee586f7740d1570bbd5'));
});

test('overlay: vendored snapshot applied to the live fixture', () => {
  const d = conv();
  const out = applyOverlay(d, vendored, { gameMode: 'regular' });
  // Quêtes désactivées par la communauté.
  assert.equal(task(out, '596a204686f774576d4c95de'), undefined);
  assert.equal(task(out, '59c93e8e86f7742a406989c4'), undefined);
  const t = task(out, '59689ee586f7740d1570bbd5');
  assert.deepEqual(t.traderRequirements.map(r => [r.trader.name, r.requirementType, r.value]), [['La Toubib', 'loyaltyLevel', 2]]);
  assert.equal(t.name, task(d, '59689ee586f7740d1570bbd5').name); // nom français conservé
});

test('overlay: objective patch keeps French description, applies other fields, converts maps/zones', () => {
  const d = { tasks: [{
    id: 'q1', name: 'Quête', trader: { id: PRAPOR, name: 'Prapor' }, taskRequirements: [], traderRequirements: [],
    objectives: [
      { id: 'o1', type: 'shoot', description: 'Éliminer 5 Scavs', optional: false, count: 5, maps: [] },
      { id: 'o2', type: 'visit', description: 'Visiter', optional: false, maps: [] },
    ],
  }], maps: [{ id: 'm-shore', normalizedName: 'shoreline', name: 'Littoral' }] };
  const out = applyOverlay(d, { tasks: { q1: { objectives: {
    o1: { description: 'Eliminate 7 Scavs', count: 7, maps: [{ id: 'm-shore', name: 'Shoreline' }], usingWeapon: [{ id: 'w' }] },
    o2: { zones: [{ map: { id: 'x', name: 'Ground Zero' }, outline: [], position: { x: 1, y: 2, z: 3 } }] },
    o3: { id: 'o3', type: 'extract', description: 'Survive and extract', optional: false, count: 1 },
  } } } });
  const [o1, o2, o3] = task(out, 'q1').objectives;
  assert.equal(o1.description, 'Éliminer 5 Scavs');
  assert.equal(o1.count, 7);
  assert.deepEqual(o1.maps, [{ normalizedName: 'shoreline' }]);
  assert.equal(o1.usingWeapon, undefined); // champs inconnus de l'app ignorés
  assert.deepEqual(o2.zones, [{ map: { normalizedName: 'ground-zero' }, position: { x: 1, y: 2, z: 3 } }]);
  assert.equal(o2.description, 'Visiter');
  assert.deepEqual(o3, { id: 'o3', type: 'extract', description: 'Survive and extract', optional: false, count: 1, maps: [] });
});

test('overlay: objectives given as an array replace the list, keeping French text of known ids', () => {
  const d = { tasks: [{ id: 'q1', name: 'Q', taskRequirements: [], traderRequirements: [],
    objectives: [{ id: 'o1', type: 'shoot', description: 'FR', optional: false, maps: [] }, { id: 'o2', type: 'visit', description: 'FR2', optional: false, maps: [] }] }], maps: [] };
  const out = applyOverlay(d, { tasks: { q1: { objectives: [
    { id: 'o1', type: 'shoot', description: 'EN', optional: false, count: 3 },
    { id: 'o9', type: 'visit', description: 'New', optional: true },
  ] } } });
  assert.deepEqual(task(out, 'q1').objectives.map(o => [o.id, o.description, o.count]), [['o1', 'FR', 3], ['o9', 'New', undefined]]);
});

test('overlay: scalar fields, prerequisites and rewards; French names preferred', () => {
  const d = { tasks: [
    { id: 'a', name: 'Une', trader: { id: PRAPOR, name: 'Prapor' }, taskRequirements: [], traderRequirements: [], objectives: [] },
    { id: 'b', name: 'Bé', minPlayerLevel: 5, experience: 100, wikiLink: 'https://old', trader: { id: THERAPIST, name: 'La Toubib' },
      taskRequirements: [], traderRequirements: [], objectives: [{ id: 'o', type: 'giveItem', description: 'Remettre', items: [{ id: 'i1', name: 'Briquet', shortName: 'Briq' }] }],
      finishRewards: { items: [], traderStanding: [], offerUnlock: [] } },
  ], maps: [] };
  const out = applyOverlay(d, { tasks: { b: {
    name: 'English name', minPlayerLevel: 40, experience: 9000, wikiLink: 'https://new',
    taskRequirements: [{ task: { id: 'a', name: 'One' }, status: ['complete'] }, { task: { id: 'ghost', name: 'Ghost' }, status: ['complete'] }],
    finishRewards: { traderStanding: [{ trader: { id: THERAPIST, name: 'Therapist' }, standing: 0.1 }],
      items: [{ count: 2, item: { id: 'i1', name: 'Lighter', shortName: 'L' } }, { count: 5, item: { id: 'i2', name: 'Dollars', shortName: 'USD' } }] },
  } } });
  const b = task(out, 'b');
  assert.equal(b.name, 'Bé');
  assert.equal(b.minPlayerLevel, 40);
  assert.equal(b.experience, 9000);
  assert.equal(b.wikiLink, 'https://new');
  assert.deepEqual(b.taskRequirements, [{ task: { id: 'a', name: 'Une' }, status: ['complete'] }]);
  assert.deepEqual(b.finishRewards.traderStanding, [{ trader: { id: THERAPIST, name: 'La Toubib' }, standing: 0.1 }]);
  assert.deepEqual(b.finishRewards.items, [{ count: 2, item: { id: 'i1', name: 'Briquet' } }, { count: 5, item: { id: 'i2', name: 'Dollars' } }]);
  assert.deepEqual(b.finishRewards.offerUnlock, []);
});

test('overlay: game-mode patches applied after the common ones', () => {
  const d = { tasks: [{ id: 'q', name: 'Q', taskRequirements: [], traderRequirements: [], objectives: [{ id: 'o', type: 'extract', description: 'FR', count: 5, maps: [] }] }], maps: [] };
  const ov = { tasks: { q: { objectives: { o: { count: 6 } } } }, modes: { pve: { tasks: { q: { objectives: { o: { count: 7 } } } } } } };
  assert.equal(task(applyOverlay(d, ov, { gameMode: 'regular' }), 'q').objectives[0].count, 6);
  assert.equal(task(applyOverlay(d, ov, { gameMode: 'pve' }), 'q').objectives[0].count, 7);
});

test('overlay: tasksAdd — prestige tasks skipped, others converted and appended', () => {
  const d = { tasks: [{ id: 'a', name: 'Une', taskRequirements: [], traderRequirements: [], objectives: [] }], maps: [{ id: 'm1', normalizedName: 'customs' }] };
  const out = applyOverlay(d, { tasksAdd: {
    p: { id: 'p', name: 'Prestige', trader: { id: PRAPOR, name: 'Prapor' }, requiredPrestige: { prestigeLevel: 4 }, objectives: [] },
    n: { id: 'n', name: 'New', trader: { id: PRAPOR, name: 'Prapor' }, minPlayerLevel: 10, factionName: 'Any',
      taskRequirements: [{ task: { id: 'a', name: 'One' }, status: ['complete'] }],
      objectives: [{ id: 'n1', type: 'visit', description: 'Go', optional: false, maps: [{ id: 'm1', name: 'Customs' }] }] },
    bad: { id: 'bad', name: 'Sans objectifs' },
  } });
  assert.deepEqual(out.tasks.map(t => t.id), ['a', 'n']);
  const n = task(out, 'n');
  assert.equal(n.minPlayerLevel, 10);
  assert.deepEqual(n.trader, { id: PRAPOR, name: 'Prapor' });
  assert.deepEqual(n.taskRequirements, [{ task: { id: 'a', name: 'Une' }, status: ['complete'] }]);
  assert.deepEqual(n.objectives[0].maps, [{ normalizedName: 'customs' }]);
  assert.deepEqual(n.traderRequirements, []);
});

// RF2 : verrou de fidélité.
const llTask = (type = 'loyaltyLevel', trader = { id: PRAPOR, name: 'Prapor' }) => ({
  id: 'll', name: 'Gated', minPlayerLevel: 1, factionName: 'Any', taskRequirements: [{ task: { id: 'pre', name: 'Pré' }, status: ['complete'] }],
  traderRequirements: [{ trader, requirementType: type, compareMethod: '>=', value: 2 }], objectives: [],
});
const withLoyalty = (loyalty, completed = ['pre']) => ({ ...defaultProgress(), completed, settings: { ...defaultProgress().settings, level: 50, loyalty } });

test('RF2: LL 2 at Prapor blocks at LL 1 (default) and unblocks at LL 2', () => {
  const t = llTask();
  assert.deepEqual(questState(t, withLoyalty({}), new Map()), { state: 'blocked', reason: 'LL 2 requis chez Prapor' });
  assert.deepEqual(questState(t, withLoyalty({ [PRAPOR]: 1 }), new Map()), { state: 'blocked', reason: 'LL 2 requis chez Prapor' });
  assert.equal(questState(t, withLoyalty({ [PRAPOR]: 2 }), new Map()).state, 'available');
  assert.equal(questState(t, withLoyalty({ [PRAPOR]: 4 }), new Map()).state, 'available');
  // requirementType « level » (JSON/overlay brut) traité pareil.
  assert.equal(questState(llTask('level'), withLoyalty({}), new Map()).state, 'blocked');
  assert.equal(questState(llTask('level'), withLoyalty({ [PRAPOR]: 2 }), new Map()).state, 'available');
  // Marchand sans id (démo) : clé = nom.
  const byName = llTask('loyaltyLevel', { name: 'Prapor' });
  assert.equal(questState(byName, withLoyalty({}), new Map()).state, 'blocked');
  assert.equal(questState(byName, withLoyalty({ Prapor: 2 }), new Map()).state, 'available');
  // Ancienne progression sans loyalty : défaut 1.
  const old = { completed: ['pre'], settings: { level: 50, faction: 'USEC', gameMode: 'regular' } };
  assert.equal(questState(t, old, new Map()).state, 'blocked');
  // Autres types : indicatifs.
  const rep = { ...t, traderRequirements: [{ trader: { id: PRAPOR, name: 'Prapor' }, requirementType: 'reputation', value: 0.5 }] };
  assert.equal(questState(rep, withLoyalty({}), new Map()).state, 'available');
});

test('RF2: completing prerequisites does not bypass the LL gate', async () => {
  const { completeWithPrereqs } = await import('../js/quests.js');
  const pre = { id: 'pre', name: 'Pré', taskRequirements: [], traderRequirements: [], objectives: [] };
  const t = llTask();
  const byId = new Map([[pre.id, pre], [t.id, t]]);
  const p = completeWithPrereqs('pre', withLoyalty({}, []), byId);
  assert.deepEqual(p.settings.loyalty, {});
  assert.deepEqual(questState(t, p, byId), { state: 'blocked', reason: 'LL 2 requis chez Prapor' });
});

test('RF3: a disabled overlay task is absent from mapScores and firNeeds', () => {
  const progress = { ...defaultProgress(), settings: { ...defaultProgress().settings, level: 50 } };
  const before = firNeeds(demo.tasks, progress);
  assert.ok(before.some(e => e.tasks.includes('Collecte de cigarettes')));
  const out = applyOverlay(demo, { tasks: { 't-fir1': { disabled: true }, 't-a': { disabled: true } } });
  const byId = new Map(out.tasks.map(t => [t.id, t]));
  assert.ok(!out.tasks.some(t => t.id === 't-fir1' || t.id === 't-a'));
  assert.ok(!firNeeds(out.tasks, progress).some(e => e.tasks.includes('Collecte de cigarettes')));
  assert.ok(mapScores(demo.tasks, progress, new Map(demo.tasks.map(t => [t.id, t]))).some(s => s.tasks.some(t => t.id === 't-a')));
  assert.ok(!mapScores(out.tasks, progress, byId).some(s => s.tasks.some(t => t.id === 't-a' || t.id === 't-fir1')));
});

// Chargement.
const res = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

test('loadOverlay: remote first, vendored when remote fails or is invalid', async () => {
  const remote = { ...meta('2026-12-01T00:00:00Z'), tasks: {} };
  const local = { ...meta('2026-08-20T00:00:00Z'), tasks: {} };
  const calls = [];
  const fetchOk = async url => { calls.push(url); return url === OVERLAY_URL ? res(remote) : res(local); };
  assert.equal(await loadOverlay({ fetchFn: fetchOk }), remote);
  assert.deepEqual(calls, [OVERLAY_URL]);
  const fetchDown = async url => { if (url === OVERLAY_URL) throw new TypeError('Failed to fetch'); return res(local); };
  assert.equal(await loadOverlay({ fetchFn: fetchDown }), local);
  const fetchBad = async url => (url === OVERLAY_URL ? res({ nope: 1 }) : res(local));
  assert.equal(await loadOverlay({ fetchFn: fetchBad }), local);
  const fetch500 = async url => (url === OVERLAY_URL ? res(null, false) : res(local));
  assert.equal(await loadOverlay({ fetchFn: fetch500 }), local);
  const allDown = async () => { throw new TypeError('x'); };
  assert.equal(await loadOverlay({ fetchFn: allDown }), null);
});

test('loadRemoteOverlay: gives up after the timeout', async () => {
  let aborted = false;
  const hang = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => { aborted = true; reject(new Error('abort')); }));
  const t0 = Date.now();
  await assert.rejects(loadRemoteOverlay({ fetchFn: hang, timeoutMs: 30 }));
  assert.ok(Date.now() - t0 < 1000);
  assert.ok(aborted);
  assert.deepEqual(await loadVendoredOverlay({ fetchFn: async () => res(vendored) }), vendored);
});

test('isNewerOverlay compares $meta.generated', () => {
  assert.equal(isNewerOverlay(meta('2026-12-01T00:00:00Z'), meta('2026-08-20T00:00:00Z')), true);
  assert.equal(isNewerOverlay(meta('2026-08-20T00:00:00Z'), meta('2026-08-20T00:00:00Z')), false);
  assert.equal(isNewerOverlay(meta('2026-01-01T00:00:00Z'), meta('2026-08-20T00:00:00Z')), false);
  assert.equal(isNewerOverlay(meta('2026-01-01T00:00:00Z'), null), true);
  assert.equal(isNewerOverlay(null, meta('2026-01-01T00:00:00Z')), false);
  assert.equal(isNewerOverlay({ tasks: {} }, meta('2026-01-01T00:00:00Z')), false);
});
