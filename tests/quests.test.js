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

test('toBring lists keys and non-FIR items', () => {
  assert.deepEqual(toBring([get('t-key'), get('t-c')]).sort(), ['Clé du bureau du directeur', 'Détecteur de mouvement MR-43']);
  assert.deepEqual(toBring([get('t-fir1')]), []);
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
  assert.equal(closed[0].urgent, false); // x fermée (y faite) : listée mais pas urgente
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
