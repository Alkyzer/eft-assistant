import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultProgress, exportCode, importCode, loadProgress, saveProgress } from '../js/progress.js';

const fakeStorage = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };

test('roundtrip export/import equals input', () => {
  const p = { completed: ['a', 'é-quête'], settings: { level: 42, faction: 'BEAR', gameMode: 'pve' } };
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
  const p = { completed: ['x'], settings: { level: 10, faction: 'BEAR', gameMode: 'regular' } };
  saveProgress(p, s);
  assert.deepEqual(loadProgress(s), p);
  assert.doesNotThrow(() => saveProgress(p, { setItem() { throw new Error('full'); } }));
});
