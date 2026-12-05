import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultProgress, exportCode, importCode, loadProgress, saveProgress } from '../js/progress.js';

const fakeStorage = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };

test('roundtrip export/import equals input', () => {
  const p = { completed: ['a', 'é-quête'], story: ['s1'], settings: { level: 42, faction: 'BEAR', gameMode: 'pve', loyalty: { '54cb50c76803fa8b248b4571': 3, Prapor: 2 } } };
  const code = exportCode(p);
  assert.ok(code.startsWith('EFT1:'));
  assert.deepEqual(importCode(code), p);
});

test('importCode rejects garbage', () => {
  assert.throws(() => importCode('garbage'), { message: 'Code invalide' });
  assert.throws(() => importCode('EFT1:!!!'), { message: 'Code invalide' });
  assert.throws(() => importCode('EFT1:' + btoa('{"x":1}')), { message: 'Code invalide' });
});

test('loadProgress tolerates throwing storage', () => {
  const s = { getItem() { throw new Error('boom'); } };
  assert.deepEqual(loadProgress(s), defaultProgress());
  assert.deepEqual(loadProgress({}), defaultProgress());
});

test('saveProgress then loadProgress roundtrips', () => {
  const s = fakeStorage();
  const p = { completed: ['x'], story: [], settings: { level: 10, faction: 'BEAR', gameMode: 'regular', loyalty: { Prapor: 4 } } };
  saveProgress(p, s);
  assert.deepEqual(loadProgress(s), p);
  assert.doesNotThrow(() => saveProgress(p, { setItem() { throw new Error('full'); } }));
});

// RF1 : anciennes sauvegardes / anciens codes sans loyalty ni story.
const OLD = { completed: ['x', 'y'], settings: { level: 12, faction: 'BEAR', gameMode: 'pve' } };
const withDefaults = o => ({ ...o, story: [], settings: { ...o.settings, loyalty: {} } });

test('RF1: old saved progress without loyalty/story loads with defaults', () => {
  const s = fakeStorage();
  s.setItem('eft-assistant:v1', JSON.stringify(OLD));
  assert.deepEqual(loadProgress(s), withDefaults(OLD));
  assert.deepEqual(defaultProgress().settings.loyalty, {});
  assert.deepEqual(defaultProgress().story, []);
});

test('RF1: old export code without loyalty/story imports with defaults', () => {
  // Code produit par la v1 (même encodage, sans les nouveaux champs).
  const bytes = new TextEncoder().encode(JSON.stringify(OLD));
  const old = 'EFT1:' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.deepEqual(importCode(old), withDefaults(OLD));
});

test('loyalty and story are sanitized (1–4 integers, string ids)', () => {
  const s = fakeStorage();
  s.setItem('eft-assistant:v1', JSON.stringify({ completed: [], story: ['a', 3, null, 'b'],
    settings: { level: 5, loyalty: { a: 2, b: 9, c: 0, d: '3', e: 2.6, f: null, g: 4 } } }));
  const p = loadProgress(s);
  assert.deepEqual(p.settings.loyalty, { a: 2, b: 4, c: 1, e: 3, g: 4 });
  assert.deepEqual(p.story, ['a', 'b']);
  s.setItem('eft-assistant:v1', JSON.stringify({ completed: [], story: 'x', settings: { loyalty: [3] } }));
  assert.deepEqual(loadProgress(s).settings.loyalty, {});
  assert.deepEqual(loadProgress(s).story, []);
});
