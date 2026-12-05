import test from 'node:test';
import assert from 'node:assert/strict';
import { TASKS_QUERY, MAPS_QUERY, loadData } from '../js/api.js';

const H6 = 6 * 3600 * 1000;
const NOW = 1_800_000_000_000;
const key = m => `eft-assistant:data:${m}`;

function makeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    _m: m,
  };
}
function okFetch(body, calls = []) {
  const f = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => body };
  };
  f.calls = calls;
  return f;
}
const cached = (fetchedAt, gameMode = 'regular') =>
  JSON.stringify({ tasks: [{ id: 'c', name: 'c' }], maps: [{ id: 'cm', normalizedName: 'cm' }], fetchedAt, gameMode });

test('queries: balanced braces, lang fr and gameMode', () => {
  for (const q of [TASKS_QUERY('regular'), MAPS_QUERY('pve')]) {
    let depth = 0;
    for (const ch of q) {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      assert.ok(depth >= 0);
    }
    assert.equal(depth, 0);
    assert.ok(q.includes('lang: fr'));
  }
  assert.ok(TASKS_QUERY('regular').includes('gameMode: regular'));
  assert.ok(MAPS_QUERY('pve').includes('gameMode: pve'));
  assert.ok(TASKS_QUERY('pve').includes('gameMode: pve'));
});

test('fresh cache: no fetch', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 + 1000) });
  const fetchFn = okFetch({});
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW });
  assert.equal(fetchFn.calls.length, 0);
  assert.equal(r.stale, false);
  assert.equal(r.tasks[0].id, 'c');
});

test('cache of another gameMode is ignored', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - 1000, 'regular') });
  const fetchFn = okFetch({ data: { tasks: [], maps: [] } });
  await loadData({ gameMode: 'pve', fetchFn, storage, now: NOW });
  assert.equal(fetchFn.calls.length, 1);
});

test('expired cache refetches and stores', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 - 1) });
  const calls = [];
  const fetchFn = okFetch({ data: { tasks: [{ id: 'n', name: 'n' }], maps: [{ id: 'nm', normalizedName: 'nm' }] } }, calls);
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.tarkov.dev/graphql');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers['Content-Type'], 'application/json');
  const body = JSON.parse(calls[0].opts.body);
  assert.ok(body.query.includes('tasks(') && body.query.includes('maps('));
  assert.equal(r.tasks[0].id, 'n');
  assert.equal(r.fetchedAt, NOW);
  assert.equal(r.stale, false);
  const stored = JSON.parse(storage.getItem(key('regular')));
  assert.equal(stored.fetchedAt, NOW);
  assert.equal(stored.gameMode, 'regular');
  assert.equal(stored.tasks[0].id, 'n');
});

test('fetch rejects + cache: stale', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 - 5000) });
  const fetchFn = async () => { throw new TypeError('network'); };
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW });
  assert.equal(r.stale, true);
  assert.equal(r.fetchedAt, NOW - H6 - 5000);
  assert.equal(r.tasks[0].id, 'c');
});

test('non-2xx counts as failure', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 - 5000) });
  const fetchFn = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW });
  assert.equal(r.stale, true);
});

test('RF5: fetch rejects and no cache throws API injoignable', async () => {
  const fetchFn = async () => { throw new TypeError('network'); };
  await assert.rejects(
    loadData({ gameMode: 'regular', fetchFn, storage: makeStorage(), now: NOW }),
    { message: 'API injoignable' },
  );
});

test('errors with partial data are accepted when data.tasks exists', async () => {
  const fetchFn = okFetch({ errors: [{ message: 'x' }], data: { tasks: [{ id: 'p', name: 'p' }], maps: null } });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage: makeStorage(), now: NOW });
  assert.equal(r.tasks[0].id, 'p');
  assert.deepEqual(r.maps, []);
});

test('errors without data.tasks is a failure', async () => {
  const fetchFn = okFetch({ errors: [{ message: 'x' }], data: null });
  await assert.rejects(
    loadData({ gameMode: 'regular', fetchFn, storage: makeStorage(), now: NOW }),
    { message: 'API injoignable' },
  );
});

test('partial response is returned but not cached; next call refetches', async () => {
  const storage = makeStorage();
  const fetchFn = okFetch({ errors: [{ message: 'x' }], data: { tasks: [{ id: 'p', name: 'p' }], maps: null } });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW });
  assert.equal(r.partial, true);
  assert.equal(storage._m.size, 0);
  await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW + 1000 });
  assert.equal(fetchFn.calls.length, 2);
});

test('errors with complete data is also partial and not cached', async () => {
  const storage = makeStorage();
  const fetchFn = okFetch({ errors: [{ message: 'x' }], data: { tasks: [], maps: [] } });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW });
  assert.equal(r.partial, true);
  assert.equal(storage._m.size, 0);
});

test('I3: null elements in a partial response are dropped, not fatal', async () => {
  const fetchFn = okFetch({
    errors: [{ message: 'x' }],
    data: {
      tasks: [null, { id: 'p', name: 'P', taskRequirements: [null, { task: null, status: ['complete'] }],
        objectives: [null, { id: 'o', items: [null, { id: 'i', name: 'I' }], requiredKeys: [[null, { name: 'K' }], null] }] },
      { id: 'noname' }],
      maps: [null, { name: 'Sans id' }, { normalizedName: 'customs', extracts: [null, { id: 'e' }] }],
    },
  });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage: makeStorage(), now: NOW });
  assert.equal(r.partial, true);
  assert.deepEqual(r.tasks.map(t => t.id), ['p']);
  assert.deepEqual(r.tasks[0].taskRequirements, []);
  assert.equal(r.tasks[0].objectives.length, 1);
  assert.deepEqual(r.tasks[0].objectives[0].items, [{ id: 'i', name: 'I' }]);
  assert.deepEqual(r.tasks[0].objectives[0].requiredKeys, [[{ name: 'K' }]]);
  assert.deepEqual(r.maps.map(m => m.normalizedName), ['customs']);
  assert.equal(r.maps[0].extracts.length, 1);
});

test('I3: a cache holding null elements is sanitized too', async () => {
  const storage = makeStorage({ [key('regular')]: JSON.stringify({ tasks: [null, { id: 'c', name: 'C', objectives: [null] }], maps: [null], fetchedAt: NOW - 1000, gameMode: 'regular' }) });
  const r = await loadData({ gameMode: 'regular', fetchFn: okFetch({}), storage, now: NOW });
  assert.deepEqual(r.tasks, [{ id: 'c', name: 'C', objectives: [], taskRequirements: [] }]);
  assert.deepEqual(r.maps, []);
});

test('M1: a hung request times out and falls back to the cache', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 - 5000) });
  let signal;
  const fetchFn = (url, opts) => { signal = opts.signal; return new Promise(() => {}); };
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW, timeoutMs: 20 });
  assert.equal(r.stale, true);
  assert.equal(r.tasks[0].id, 'c');
  assert.equal(signal.aborted, true);
});

test('M1: timeout with no cache throws API injoignable', async () => {
  const fetchFn = () => new Promise(() => {});
  await assert.rejects(
    loadData({ gameMode: 'regular', fetchFn, storage: makeStorage(), now: NOW, timeoutMs: 20 }),
    { message: 'API injoignable' },
  );
});

test('M1: default request carries an abort signal', async () => {
  const fetchFn = okFetch({ data: { tasks: [], maps: [] } });
  await loadData({ gameMode: 'regular', fetchFn, storage: makeStorage(), now: NOW });
  assert.ok(fetchFn.calls[0].opts.signal instanceof AbortSignal);
});

test('I3: partial response with no readable task falls back to the cache', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 - 5000) });
  const fetchFn = okFetch({ errors: [{ message: 'x' }], data: { tasks: [null], maps: [] } });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW });
  assert.equal(r.stale, true);
  assert.equal(r.tasks[0].id, 'c');
});
