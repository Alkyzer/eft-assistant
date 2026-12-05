import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultProgress } from '../js/progress.js';
import { questState, completeWithPrereqs, uncomplete, mapScores, firNeeds, toBring } from '../js/quests.js';

const demo = JSON.parse(readFileSync(new URL('../data/demo.json', import.meta.url), 'utf8'));
const tasks = demo.tasks;
const byId = new Map(tasks.map(t => [t.id, t]));
const get = id => byId.get(id);
const prog = (over = {}, completed = []) => {
  const p = defaultProgress();
  return { completed, settings: { ...p.settings, ...over } };
};

test('chain: C blocked until B done', () => {
  assert.deepEqual(questState(get('t-c'), prog({ level: 20 }), byId), { state: 'blocked', reason: "Terminer « Nettoyage des dortoirs » d'abord" });
  assert.equal(questState(get('t-a'), prog({ level: 20 }), byId).state, 'available');
  assert.equal(questState(get('t-a'), prog({}, ['t-a']), byId).state, 'done');
});

test('level gating', () => {
  assert.deepEqual(questState(get('t-lvl'), prog({ level: 10 }), byId), { state: 'blocked', reason: 'Niveau 15 requis' });
  assert.equal(questState(get('t-lvl'), prog({ level: 15 }), byId).state, 'available');
});

test('faction gating', () => {
  assert.deepEqual(questState(get('t-bear'), prog({ faction: 'USEC' }), byId), { state: 'blocked', reason: 'Réservée aux BEAR' });
  assert.equal(questState(get('t-bear'), prog({ faction: 'BEAR' }), byId).state, 'available');
});

test('RF4: exclusive choice', () => {
  assert.deepEqual(questState(get('t-x'), prog(), byId), { state: 'exclusive', reason: 'Choix exclusif avec « Le choix du mécano »' });
  const closed = questState(get('t-x'), prog({}, ['t-y']), byId);
  assert.equal(closed.state, 'blocked');
  assert.equal(closed.reason, 'Choix exclusif avec « Le choix du mécano »');
});

test('tasksById accepts plain object', () => {
  const obj = Object.fromEntries(byId);
  assert.equal(questState(get('t-c'), prog({ level: 20 }), obj).state, 'blocked');
});

test('completeWithPrereqs adds chain and does not mutate', () => {
  const p = prog();
  const r = completeWithPrereqs('t-c', p, byId);
  for (const id of ['t-a', 't-b', 't-c']) assert.ok(r.completed.includes(id));
  assert.equal(r.completed.length, 3);
  assert.deepEqual(p.completed, []);
  assert.deepEqual(completeWithPrereqs('t-c', r, byId).completed.sort(), r.completed.slice().sort());
});

test('completeWithPrereqs ignores failed-only requirements', () => {
  assert.deepEqual(completeWithPrereqs('t-x', prog(), byId).completed, ['t-x']);
});

test('RF3: uncomplete cascades to dependents', () => {
  const done = completeWithPrereqs('t-c', prog(), byId);
  const r = uncomplete('t-a', done, byId);
  assert.deepEqual(r.completed, []);
  assert.equal(done.completed.length, 3);
  const r2 = uncomplete('t-c', done, byId);
  assert.deepEqual(r2.completed.sort(), ['t-a', 't-b']);
});

test('mapScores puts customs first', () => {
  const res = mapScores(tasks, prog({ level: 5 }), byId);
  assert.equal(res[0].map, 'customs');
  const ids = res[0].tasks.map(t => t.id);
  assert.ok(ids.includes('t-a') && ids.includes('t-fir1') && ids.includes('t-key'));
  assert.ok(!ids.includes('t-c'));
  assert.ok(res[0].count > res.find(r => r.map === 'woods').count);
});

test('firNeeds sums shared item and marks urgent', () => {
  const res = firNeeds(tasks, prog({ level: 5 }));
  assert.equal(res.length, 1);
  assert.equal(res[0].item.id, 'i-zibbo');
  assert.equal(res[0].count, 5);
  assert.equal(res[0].urgent, true);
  assert.deepEqual(res[0].tasks.sort(), ['Allumer la mèche', 'Collecte de cigarettes']);
  assert.equal(firNeeds(tasks, prog({}, ['t-fir1', 't-fir2'])).length, 0);
});

test('toBring lists keys and items to plant on the map', () => {
  assert.deepEqual(toBring([get('t-key'), get('t-c')], 'customs').sort(), ['Clé du bureau du directeur', 'Détecteur de mouvement MR-43']);
  assert.deepEqual(toBring([get('t-fir1')], 'customs'), []);
  assert.deepEqual(toBring([get('t-key'), get('t-c')], 'woods'), []);
});

const fir = (id, over = {}) => ({
  id, name: id, minPlayerLevel: 1, factionName: 'Any', taskRequirements: [], map: null,
  objectives: [{ id: id + 'o', type: 'giveItem', optional: false, count: 1, foundInRaid: true, maps: [], items: [{ id: 'i-' + id, name: 'Objet ' + id, shortName: id }] }],
  ...over,
});

test('exclusive task counts for its map', () => {
  const y = { id: 'y', name: 'Y', minPlayerLevel: 1, factionName: 'Any', taskRequirements: [], objectives: [] };
  const x = { id: 'x', name: 'X', minPlayerLevel: 1, factionName: 'Any', map: { normalizedName: 'woods' },
    taskRequirements: [{ task: { id: 'y', name: 'Y' }, status: ['failed'] }],
    objectives: [{ id: 'xo', type: 'shoot', optional: false, maps: [{ normalizedName: 'woods' }] }] };
  const all = [x, y];
  const res = mapScores(all, prog(), new Map(all.map(t => [t.id, t])));
  assert.equal(res[0].map, 'woods');
  assert.deepEqual(res[0].tasks.map(t => t.id), ['x']);
});

test('exclusive task FIR item is urgent', () => {
  const y = fir('y');
  const x = fir('x', { taskRequirements: [{ task: { id: 'y', name: 'Y' }, status: ['failed'] }] });
  const closed = firNeeds([x, y], prog({}, ['y']));
  assert.equal(closed.length, 0); // x fermée pour toujours (y faite) : rien à garder
  const res2 = firNeeds([x], prog());
  assert.equal(res2[0].urgent, true);
});

test('BEAR-only FIR item absent for USEC player', () => {
  const b = fir('b', { factionName: 'BEAR' });
  assert.equal(firNeeds([b], prog({ faction: 'USEC' })).length, 0);
  assert.equal(firNeeds([b], prog({ faction: 'BEAR' })).length, 1);
});

test('optional FIR objective is ignored', () => {
  const t = fir('o');
  t.objectives[0].optional = true;
  assert.equal(firNeeds([t], prog()).length, 0);
});

test('I1: find + hand-over pair is counted once', () => {
  const t = fir('p');
  const give = t.objectives[0];
  give.count = 3;
  t.objectives = [{ ...give, id: 'pf', type: 'findItem' }, give];
  const res = firNeeds([t], prog());
  assert.equal(res.length, 1);
  assert.equal(res[0].count, 3);
});

test('I1: findItem without a matching hand-over still counts', () => {
  const t = fir('q');
  t.objectives[0].type = 'findItem';
  assert.equal(firNeeds([t], prog())[0].count, 1);
});

test('I1: alternatives make one « un parmi » line with the count once', () => {
  const t = fir('r');
  t.objectives[0].count = 2;
  t.objectives[0].items = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Bêta' }];
  const res = firNeeds([t], prog());
  assert.equal(res.length, 1);
  assert.equal(res[0].count, 2);
  assert.equal(res[0].item.name, 'Un parmi : Alpha, Bêta');
  assert.equal(res[0].alternatives.length, 2);
});

test('I1: long alternative lists are truncated', () => {
  const t = fir('s');
  t.objectives[0].items = Array.from({ length: 30 }, (_, i) => ({ id: 'z' + i, name: 'N' + i }));
  assert.equal(firNeeds([t], prog())[0].item.name, 'Un parmi : N0, N1, N2, N3 … (+26)');
});

const obj = (over) => ({ id: 'o' + Math.random(), type: 'visit', optional: false, maps: [{ normalizedName: 'customs' }], ...over });
const task = objectives => ({ id: 'tb', name: 'TB', minPlayerLevel: 1, factionName: 'Any', taskRequirements: [], map: null, objectives });

test('I2: toBring keeps only mandatory objectives on this map, no hand-over items', () => {
  const t = task([
    obj({ requiredKeys: [[{ name: 'Clé A' }]] }),
    obj({ requiredKeys: [[{ name: 'Clé Woods' }]], maps: [{ normalizedName: 'woods' }] }),
    obj({ optional: true, requiredKeys: [[{ name: 'Clé facultative' }]] }),
    obj({ type: 'giveItem', foundInRaid: false, items: [{ id: 'u', name: 'Clé USB' }] }),
    obj({ type: 'mark', markerItem: { name: 'Marqueur MS2000' } }),
    obj({ type: 'useItem', items: [{ id: 'f', name: 'Fusée rouge' }] }),
    obj({ type: 'plantItem', foundInRaid: true, items: [{ id: 'w', name: 'Montre' }] }),
  ]);
  assert.deepEqual(toBring([t], 'customs').sort(), ['Clé A', 'Fusée rouge', 'Marqueur MS2000', 'Montre']);
});

test('I2: alternative keys are shown as « une parmi »', () => {
  const t = task([obj({ requiredKeys: [[{ name: 'Clé A' }, { name: 'Clé B' }], [{ name: 'Clé C' }]] })]);
  assert.deepEqual(toBring([t], 'customs'), ['une parmi : Clé A, Clé B', 'Clé C']);
});

test('I3: null elements do not crash the quest logic', () => {
  const t = task([null, obj({ requiredKeys: [null, [null, { name: 'Clé A' }]] }),
    obj({ type: 'giveItem', foundInRaid: true, count: 1, items: [null, { id: 'i', name: 'I' }] })]);
  t.taskRequirements = [null, { task: null, status: ['complete'] }];
  const all = [t];
  const ids = new Map(all.map(x => [x.id, x]));
  assert.equal(questState(t, prog(), ids).state, 'available');
  assert.equal(firNeeds(all, prog())[0].item.name, 'I');
  assert.deepEqual(toBring(all, 'customs'), ['Clé A']);
  assert.equal(mapScores(all, prog(), ids)[0].map, 'customs');
  assert.deepEqual(completeWithPrereqs('tb', prog(), ids).completed, ['tb']);
  assert.deepEqual(uncomplete('tb', prog({}, ['tb']), ids).completed, []);
});

test('traderList: one entry per trader (id, else name), from quest givers and trader requirements', async () => {
  const { traderList, loyaltyOf } = await import('../js/quests.js');
  const list = traderList([
    { id: 'a', trader: { id: 'P', name: 'Prapor' }, traderRequirements: [{ trader: { id: 'T', name: 'La Toubib' }, requirementType: 'loyaltyLevel', value: 2 }] },
    { id: 'b', trader: { id: 'P', name: 'Prapor' }, traderRequirements: [] },
    { id: 'c', trader: { name: 'Le Mécano' } },
    { id: 'd', trader: null },
  ]);
  assert.deepEqual(list, [{ key: 'T', name: 'La Toubib' }, { key: 'Le Mécano', name: 'Le Mécano' }, { key: 'P', name: 'Prapor' }]);
  assert.equal(loyaltyOf({ settings: {} }, { id: 'P', name: 'Prapor' }), 1);
  assert.equal(loyaltyOf({ settings: { loyalty: { P: 3 } } }, { id: 'P', name: 'Prapor' }), 3);
  assert.equal(loyaltyOf({ settings: { loyalty: { Prapor: 2 } } }, { id: 'P', name: 'Prapor' }), 2);
});

test('GraphQL query asks for trader ids', async () => {
  const { TASKS_QUERY } = await import('../js/api.js');
  const q = TASKS_QUERY('regular').replace(/\s+/g, ' ');
  assert.match(q, /trader \{ id name \} map/);
  assert.match(q, /traderRequirements \{ trader \{ id name \} requirementType compareMethod value \}/);
});

test('effective loyalty = max(setting, highest LL required by a completed quest of that trader)', async () => {
  const { questState, effectiveLoyalty, minLoyaltyFromQuests } = await import('../js/quests.js');
  const P = { id: 'P', name: 'Prapor' };
  const mk = (id, ll, type = 'level') => ({ id, name: id, minPlayerLevel: 1, trader: P, taskRequirements: [],
    traderRequirements: [{ trader: P, requirementType: type, value: ll }] });
  const done = mk('done3', 3);
  const next = mk('next3', 3);
  const next4 = mk('next4', 4);
  const ids = new Map([done, next, next4].map(t => [t.id, t]));
  const prog = (loyalty, completed) => ({ completed, settings: { level: 20, faction: 'USEC', gameMode: 'regular', ...(loyalty ? { loyalty } : {}) } });

  assert.equal(questState(next, prog(undefined, []), ids).state, 'blocked');
  assert.equal(questState(next, prog(undefined, ['done3']), ids).state, 'available');
  assert.equal(questState(next4, prog(undefined, ['done3']), ids).state, 'blocked');
  assert.equal(minLoyaltyFromQuests(prog(undefined, ['done3']), P, ids), 3);
  assert.equal(effectiveLoyalty(prog({ P: 4 }, ['done3']), P, ids), 4);
  assert.equal(questState(next4, prog({ P: 4 }, ['done3']), ids).state, 'available');
  assert.equal(effectiveLoyalty(prog({ P: 1 }, ['done3']), { id: 'x', name: 'Prapor' }, ids), 3);
});

test('loyaltyHintCount: only LL-only blocked quests, only when loyalty never set', async () => {
  const { loyaltyHintCount } = await import('../js/quests.js');
  const P = { id: 'P', name: 'Prapor' };
  const ll = { id: 'll', name: 'll', trader: P, taskRequirements: [], traderRequirements: [{ trader: P, requirementType: 'level', value: 2 }] };
  const llPre = { id: 'llp', name: 'llp', trader: P, traderRequirements: [{ trader: P, requirementType: 'level', value: 2 }],
    taskRequirements: [{ task: { id: 'zz' }, status: ['complete'] }] };
  const free = { id: 'f', name: 'f', trader: P, taskRequirements: [], traderRequirements: [] };
  const tasks = [ll, llPre, free];
  const ids = new Map(tasks.map(t => [t.id, t]));
  const prog = loyalty => ({ completed: [], settings: { level: 20, faction: 'USEC', gameMode: 'regular', ...(loyalty ? { loyalty } : {}) } });
  assert.equal(loyaltyHintCount(tasks, prog(), ids), 1);
  assert.equal(loyaltyHintCount(tasks, prog({}), ids), 1);
  assert.equal(loyaltyHintCount(tasks, prog({ P: 2 }), ids), 0);
  assert.equal(loyaltyHintCount([free], prog(), ids), 0);
});
