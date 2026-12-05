import test from 'node:test';
import assert from 'node:assert/strict';
import { TASKS_QUERY, MAPS_QUERY, loadData } from '../js/api.js';
import { buildEndpoints } from './fixtures/json-endpoints.js';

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
  JSON.stringify({ tasks: [{ id: 'c', name: 'c' }], maps: [{ id: 'cm', normalizedName: 'cm', locks: [] }], fetchedAt, gameMode });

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
  const fetchFn = okFetch({ data: { tasks: [{ id: 'n', name: 'n' }], maps: [] } });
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
  const fetchFn = okFetch({ errors: [{ message: 'x' }], data: { tasks: [{ id: 'p', name: 'p' }], maps: [] } });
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
  const r = await loadData({ gameMode: 'regular', fetchFn, storage, now: NOW, timeoutMs: 20, jsonTimeoutMs: 20 });
  assert.equal(r.stale, true);
  assert.equal(r.tasks[0].id, 'c');
  assert.equal(signal.aborted, true);
});

test('M1: timeout with no cache throws API injoignable', async () => {
  const fetchFn = () => new Promise(() => {});
  await assert.rejects(
    loadData({ gameMode: 'regular', fetchFn, storage: makeStorage(), now: NOW, timeoutMs: 20, jsonTimeoutMs: 20 }),
    { message: 'API injoignable' },
  );
});

test('M1: default request carries an abort signal', async () => {
  const fetchFn = okFetch({ data: { tasks: [{ id: 'n', name: 'n' }], maps: [] } });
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

// --- Secours json.tarkov.dev quand GraphQL est en panne -------------------------------

const GQL = 'https://api.tarkov.dev/graphql';
/** GraphQL : comportement `gql` ; json.tarkov.dev : les réponses reconstituées du fixture. */
function splitFetch(gql, calls = []) {
  const ep = buildEndpoints();
  return async (url, opts) => {
    calls.push(url);
    if (url === GQL) return gql(url, opts);
    const k = url.split('/').pop();
    if (!(k in ep)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ep[k] };
  };
}
const corsFail = async () => { throw new TypeError('Failed to fetch'); };

test('JSON fallback: GraphQL TypeError → json.tarkov.dev used, cached with source json', async () => {
  const storage = makeStorage();
  const calls = [];
  const r = await loadData({ gameMode: 'regular', fetchFn: splitFetch(corsFail, calls), storage, now: NOW });
  assert.equal(calls[0], GQL);
  assert.ok(calls.includes('https://json.tarkov.dev/regular/tasks'));
  assert.equal(r.source, 'json');
  assert.equal(r.stale, false);
  assert.equal(r.fetchedAt, NOW);
  assert.ok(r.tasks.some(t => t.name === 'Normes sanitaires - Partie 2'));
  assert.ok(r.maps.some(m => m.name === 'Douanes'));
  const stored = JSON.parse(storage.getItem(key('regular')));
  assert.equal(stored.source, 'json');
  assert.equal(stored.gameMode, 'regular');
  assert.equal(stored.tasks.length, r.tasks.length);
  // Cache frais : relu sans réseau, avec sa source.
  const again = await loadData({ gameMode: 'regular', fetchFn: corsFail, storage, now: NOW + 1000 });
  assert.equal(again.source, 'json');
  assert.equal(again.stale, false);
});

test('JSON fallback: GraphQL 422 / empty data / timeout all fall back to JSON', async () => {
  const cases = [
    async () => ({ ok: false, status: 422, json: async () => ({ errors: ['GraphQL server unavailable. Try again later.'] }) }),
    async () => ({ ok: true, status: 200, json: async () => ({ data: { tasks: [], maps: [] } }) }),
    async () => ({ ok: true, status: 200, json: async () => ({ errors: [{ message: 'x' }], data: { tasks: [null], maps: [] } }) }),
    () => new Promise(() => {}),
  ];
  for (const gql of cases) {
    const r = await loadData({ gameMode: 'pve', fetchFn: splitFetch(gql), storage: makeStorage(), now: NOW, timeoutMs: 20 });
    assert.equal(r.source, 'json');
    assert.ok(r.tasks.length > 0);
  }
});

test('JSON fallback: GraphQL success keeps source graphql and does not touch JSON', async () => {
  const calls = [];
  const storage = makeStorage();
  const gql = async () => ({ ok: true, status: 200, json: async () => ({ data: { tasks: [{ id: 'n', name: 'n' }], maps: [] } }) });
  const r = await loadData({ gameMode: 'regular', fetchFn: splitFetch(gql, calls), storage, now: NOW });
  assert.deepEqual(calls, [GQL]);
  assert.equal(r.source, 'graphql');
  assert.equal(JSON.parse(storage.getItem(key('regular'))).source, 'graphql');
});

test('JSON fallback: both fail → stale cache, or API injoignable without cache', async () => {
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 - 5000) });
  const r = await loadData({ gameMode: 'regular', fetchFn: corsFail, storage, now: NOW });
  assert.equal(r.stale, true);
  assert.equal(r.tasks[0].id, 'c');
  await assert.rejects(loadData({ gameMode: 'regular', fetchFn: corsFail, storage: makeStorage(), now: NOW }),
    { message: 'API injoignable' });
});

test('JSON fallback: its own timeout aborts the JSON downloads', async () => {
  let jsonSignal;
  const jsonLoader = ({ signal }) => { jsonSignal = signal; return new Promise(() => {}); };
  const storage = makeStorage({ [key('regular')]: cached(NOW - H6 - 5000) });
  const r = await loadData({ gameMode: 'regular', fetchFn: corsFail, storage, now: NOW, jsonTimeoutMs: 20, jsonLoader });
  assert.equal(r.stale, true);
  assert.equal(jsonSignal.aborted, true);
});

test('JSON fallback: quota exceeded keeps the in-memory data', async () => {
  const storage = { getItem: () => null, setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); } };
  const r = await loadData({ gameMode: 'regular', fetchFn: splitFetch(corsFail), storage, now: NOW });
  assert.equal(r.source, 'json');
  assert.ok(r.tasks.length > 0);
});

test('dataLabel mentions the JSON source', async () => {
  const { dataLabel } = await import('../js/dom.js');
  const at = new Date(2026, 11, 5, 9, 7).getTime();
  assert.equal(dataLabel({ fetchedAt: at, source: 'json' }), 'Données du 05/12 09:07 (source : tarkov.dev JSON)');
  assert.equal(dataLabel({ fetchedAt: at, source: 'graphql' }), 'Données du 05/12 09:07');
});

test('v1 cache without trader ids is refreshed even when fresh, and still used offline', async () => {
  const old = JSON.stringify({ tasks: [{ id: 'c', name: 'c', trader: { name: 'Prapor' } }], maps: [], fetchedAt: NOW - 1000, gameMode: 'regular' });
  const fetchFn = okFetch({ data: { tasks: [{ id: 'n', name: 'n', trader: { id: 'P', name: 'Prapor' } }], maps: [] } });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage: makeStorage({ [key('regular')]: old }), now: NOW });
  assert.equal(fetchFn.calls.length, 1);
  assert.equal(r.tasks[0].id, 'n');
  const down = async () => { throw new TypeError('Failed to fetch'); };
  const off = await loadData({ gameMode: 'regular', fetchFn: down, jsonLoader: down, storage: makeStorage({ [key('regular')]: old }), now: NOW });
  assert.equal(off.tasks[0].id, 'c');
  assert.equal(off.stale, true);
});

test('cache without raid map layers (no locks) is refreshed even when fresh, and still used offline', async () => {
  const old = JSON.stringify({ tasks: [{ id: 'c', name: 'c' }], maps: [{ id: 'cm', normalizedName: 'cm' }], fetchedAt: NOW - 1000, gameMode: 'regular' });
  const fetchFn = okFetch({ data: { tasks: [{ id: 'n', name: 'n' }], maps: [{ id: 'cm', normalizedName: 'cm', locks: [] }] } });
  const r = await loadData({ gameMode: 'regular', fetchFn, storage: makeStorage({ [key('regular')]: old }), now: NOW });
  assert.equal(fetchFn.calls.length, 1);
  assert.equal(r.tasks[0].id, 'n');
  const down = async () => { throw new TypeError('Failed to fetch'); };
  const off = await loadData({ gameMode: 'regular', fetchFn: down, jsonLoader: down, storage: makeStorage({ [key('regular')]: old }), now: NOW });
  assert.equal(off.tasks[0].id, 'c');
  assert.equal(off.stale, true);
});
