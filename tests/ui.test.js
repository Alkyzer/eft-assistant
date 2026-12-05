import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewHost } from '../js/lifecycle.js';
import { rewardsText } from '../js/views/quests.js';

const fakeRoot = () => ({ cleared: 0, replaceChildren() { this.cleared++; } });

test('vue sans handle : reconstruite à chaque rendu', () => {
  const root = fakeRoot();
  const host = createViewHost(root);
  let mounts = 0;
  const v = { render: () => { mounts++; } };
  assert.equal(host.show('#a', v, {}), 'mount');
  assert.equal(host.show('#a', v, {}), 'mount');
  assert.equal(mounts, 2);
  assert.equal(root.cleared, 2);
});

test('même onglet avec update : update au lieu de reconstruire', () => {
  const host = createViewHost(fakeRoot());
  const log = [];
  const v = { render: (_r, ctx) => { log.push(`mount${ctx.n}`); return { update: c => log.push(`update${c.n}`), cleanup: () => log.push('cleanup') }; } };
  host.show('#carte', v, { n: 1 });
  host.show('#carte', v, { n: 2 });
  host.show('#carte', v, { n: 3 });
  assert.deepEqual(log, ['mount1', 'update2', 'update3']);
});

test('changer d’onglet appelle cleanup (fonction ou objet) avant le montage suivant', () => {
  const host = createViewHost(fakeRoot());
  const log = [];
  const a = { render: () => { log.push('mountA'); return () => log.push('cleanupA'); } };
  const b = { render: () => { log.push('mountB'); return { cleanup: () => log.push('cleanupB'), update: () => log.push('updateB') }; } };
  host.show('#a', a, {});
  host.show('#a', a, {}); // pas d'update → cleanup + remontage
  host.show('#b', b, {});
  host.show('#a', a, {});
  assert.deepEqual(log, ['mountA', 'cleanupA', 'mountA', 'cleanupA', 'mountB', 'cleanupB', 'mountA']);
  assert.equal(host.key, '#a');
});

test('un cleanup qui lève n’empêche pas le montage suivant', () => {
  const host = createViewHost(fakeRoot());
  const orig = console.error; console.error = () => {};
  try {
    host.show('#a', { render: () => () => { throw new Error('x'); } }, {});
    assert.equal(host.show('#b', { render: () => {} }, {}), 'mount');
  } finally { console.error = orig; }
});

test('rewardsText : XP, réputation, objets, déblocages', () => {
  const t = {
    experience: 1200,
    finishRewards: {
      traderStanding: [{ trader: { name: 'Prapor' }, standing: 0.03 }, { trader: { name: 'Skier' }, standing: -0.01 }],
      items: [{ count: 15000, item: { name: 'Roubles' } }],
      offerUnlock: [{ trader: { name: 'Prapor' }, level: 1, item: { name: 'RGD-5' } }],
    },
  };
  const s = rewardsText(t).replace(/[  ]/g, ' ');
  assert.equal(s, '1 200 XP · Prapor +0,03 · Skier -0,01 · 15 000× Roubles · Achat débloqué : RGD-5 (Prapor NF1)');
  assert.equal(rewardsText({}), '');
  assert.equal(rewardsText({ experience: 0, finishRewards: null }), '');
});
