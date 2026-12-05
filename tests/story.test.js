import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  storyChapters, closedObjectives, chapterProgress, chapterStates, toggleObjective, objectiveText, chapterText, loadStoryFr,
} from '../js/story.js';

const overlay = JSON.parse(readFileSync(new URL('../data/overlay.json', import.meta.url), 'utf8'));
const fr = JSON.parse(readFileSync(new URL('../data/story-fr.json', import.meta.url), 'utf8'));

const A = { id: 'a', name: 'A', order: 1, autoStart: true, chapterRequirements: [], objectives: [
  { id: 'a1', type: 'main', description: 'Do a1' },
  { id: 'a2', type: 'main', description: 'Do a2' },
  { id: 'a3', type: 'optional', description: 'Maybe a3' },
] };
const B = { id: 'b', name: 'B', order: 2, chapterRequirements: [{ id: 'a', name: 'A' }], objectives: [
  { id: 'b1', type: 'main', description: 'Start' },
  { id: 'bx', type: 'main', description: 'Accept', mutuallyExclusiveWith: ['by'] },
  { id: 'by', type: 'main', description: 'Refuse', mutuallyExclusiveWith: ['bx'], endingId: 'refuse' },
] };
const C = { id: 'c', name: 'C', order: 0, chapterRequirements: [], objectives: [{ id: 'c1', type: 'main', description: 'c1' }] };
const chapters = storyChapters({ storyChapters: { b: B, a: A, c: C } });
const prog = story => ({ completed: [], story, settings: {} });

test('storyChapters : tri par order, objet ou tableau, entrées invalides ignorées', () => {
  assert.deepEqual(chapters.map(c => c.id), ['c', 'a', 'b']);
  assert.deepEqual(storyChapters({ storyChapters: [A, null, { id: 3 }, { id: 'z', objectives: 'x' }] }).map(c => c.id), ['a']);
  assert.deepEqual(storyChapters(null), []);
  assert.deepEqual(storyChapters({}), []);
  const s = storyChapters(overlay);
  assert.equal(s.length, 10);
  assert.equal(s[0].id, 'tour');
  assert.equal(s.flatMap(c => c.objectives).length, 388);
});

test('chapitre verrouillé tant que les objectifs principaux du chapitre requis ne sont pas faits', () => {
  let st = chapterStates(chapters, new Set());
  assert.equal(st.get('a').state, 'available');
  assert.equal(st.get('b').state, 'locked');
  assert.deepEqual(st.get('b').missing, ['A']);
  st = chapterStates(chapters, new Set(['a1']));
  assert.equal(st.get('b').state, 'locked');
  // l'objectif facultatif n'est pas requis
  st = chapterStates(chapters, new Set(['a1', 'a2']));
  assert.equal(st.get('a').state, 'done');
  assert.equal(st.get('b').state, 'available');
  // données réelles : Falling Skies requiert Tour
  const real = storyChapters(overlay);
  const tourMain = real[0].objectives.filter(o => o.type === 'main').map(o => o.id);
  assert.equal(chapterStates(real, new Set()).get('falling-skies').state, 'locked');
  assert.equal(chapterStates(real, new Set(tourMain)).get('falling-skies').state, 'available');
  assert.equal(chapterStates(real, new Set()).get('batya').state, 'available');
});

test('chapitre requis inconnu : verrouillé, avec son nom', () => {
  const D = { id: 'd', name: 'D', order: 5, chapterRequirements: [{ id: 'nope', name: 'Inconnu' }], objectives: [] };
  const st = chapterStates(storyChapters({ storyChapters: [D] }), new Set());
  assert.equal(st.get('d').state, 'locked');
  assert.deepEqual(st.get('d').missing, ['Inconnu']);
});

test('RF4 : cocher un objectif exclusif ferme l\'autre ; décocher le rouvre', () => {
  const b = chapters.find(c => c.id === 'b');
  let p = toggleObjective(prog([]), b, 'bx');
  assert.deepEqual(p.story, ['bx']);
  assert.deepEqual([...closedObjectives(b, new Set(p.story))], ['by']);
  // l'objectif fermé ne compte pas comme manquant
  assert.deepEqual(chapterProgress(b, new Set(p.story)), { done: 1, total: 2 });
  p = toggleObjective(p, b, 'b1');
  assert.equal(chapterStates(chapters, new Set([...p.story, 'a1', 'a2'])).get('b').state, 'done');
  // un objectif fermé ne peut pas être coché
  assert.equal(toggleObjective(p, b, 'by'), p);
  // décocher rouvre
  p = toggleObjective(p, b, 'bx');
  assert.deepEqual(p.story, ['b1']);
  assert.equal(closedObjectives(b, new Set(p.story)).size, 0);
  assert.deepEqual(chapterProgress(b, new Set(p.story)), { done: 1, total: 3 });
});

test('RF4 sur les données réelles (The Ticket)', () => {
  const ticket = storyChapters(overlay).find(c => c.id === 'the-ticket');
  const p = toggleObjective(prog([]), ticket, 'the-ticket-main-12');
  assert.ok(closedObjectives(ticket, new Set(p.story)).has('the-ticket-main-13'));
});

test('toggleObjective ne modifie pas la progression d\'origine et garde les autres champs', () => {
  const a = chapters.find(c => c.id === 'a');
  const p0 = { completed: ['q'], story: ['zz'], settings: { level: 3 } };
  const p1 = toggleObjective(p0, a, 'a1');
  assert.deepEqual(p0.story, ['zz']);
  assert.deepEqual(p1, { completed: ['q'], story: ['zz', 'a1'], settings: { level: 3 } });
  assert.deepEqual(toggleObjective(p1, a, 'a1').story, ['zz']);
  assert.deepEqual(toggleObjective({ completed: [], settings: {} }, a, 'a1').story, ['a1']); // story absent
  assert.equal(toggleObjective(p0, a, 'inconnu'), p0);
});

test('chapterProgress compte les objectifs principaux', () => {
  const a = chapters.find(c => c.id === 'a');
  assert.deepEqual(chapterProgress(a, new Set(['a3'])), { done: 0, total: 2 });
  assert.deepEqual(chapterProgress(a, new Set(['a1'])), { done: 1, total: 2 });
});

test('textes : français si présent, sinon anglais marqué VO', () => {
  const dict = { chapters: { a: { name: 'Chap A', description: 'Desc FR' } }, objectives: { a1: 'Faites a1' }, objectiveNotes: {} };
  assert.deepEqual(objectiveText(dict, A.objectives[0]), { text: 'Faites a1', vo: false });
  assert.deepEqual(objectiveText(dict, A.objectives[1]), { text: 'Do a2', vo: true });
  assert.deepEqual(objectiveText(null, A.objectives[1]), { text: 'Do a2', vo: true });
  assert.deepEqual(objectiveText(dict, { id: 'n', description: 'x', notes: 'Note EN' }).note, { text: 'Note EN', vo: true });
  const t = chapterText(dict, { ...A, description: 'Desc EN', activation: { summary: 'How EN' }, notes: 'N EN' });
  assert.deepEqual(t.name, { text: 'Chap A', vo: false });
  assert.deepEqual(t.description, { text: 'Desc FR', vo: false });
  assert.deepEqual(t.activation, { text: 'How EN', vo: true });
  assert.deepEqual(t.notes, { text: 'N EN', vo: true });
  assert.equal(chapterText(dict, A).activation, null);
});

test('couverture : chaque chapitre et objectif de data/overlay.json a son texte français', () => {
  const nonEmpty = s => typeof s === 'string' && s.trim().length > 0;
  const missing = [];
  for (const c of storyChapters(overlay)) {
    const t = fr.chapters[c.id];
    if (!t || !nonEmpty(t.name) || !nonEmpty(t.description)) missing.push(`chapitre ${c.id}`);
    if (c.activation?.summary && !nonEmpty(t?.activation)) missing.push(`activation ${c.id}`);
    if (c.notes && !nonEmpty(t?.notes)) missing.push(`notes ${c.id}`);
    if (c.rewards?.description && !nonEmpty(t?.rewards)) missing.push(`récompenses ${c.id}`);
    for (const o of c.objectives) {
      if (!nonEmpty(fr.objectives[o.id])) missing.push(`objectif ${o.id}`);
      if (o.notes && !nonEmpty(fr.objectiveNotes?.[o.id])) missing.push(`note ${o.id}`);
      const { text, vo } = objectiveText(fr, o);
      if (vo || text === o.description) missing.push(`non traduit ${o.id}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('loadStoryFr : null si la traduction est injoignable ou invalide', async () => {
  assert.equal(await loadStoryFr({ fetchFn: async () => { throw new Error('offline'); } }), null);
  assert.equal(await loadStoryFr({ fetchFn: async () => ({ ok: false }) }), null);
  assert.equal(await loadStoryFr({ fetchFn: async () => ({ ok: true, json: async () => [] }) }), null);
  assert.deepEqual(await loadStoryFr({ fetchFn: async () => ({ ok: true, json: async () => fr }) }), fr);
});
