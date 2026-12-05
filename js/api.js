const ENDPOINT = 'https://api.tarkov.dev/graphql';
const TTL_MS = 6 * 3600 * 1000;
const TIMEOUT_MS = 10_000;
const cacheKey = gameMode => `eft-assistant:data:${gameMode}`;

const ZONES = `zones { map { normalizedName } position { x y z } }`;
const KEYS = `requiredKeys { name }`;

function tasksFragment(gameMode) {
  return `tasks(lang: fr, gameMode: ${gameMode}) {
    id name minPlayerLevel factionName kappaRequired wikiLink experience
    finishRewards { items { count item { name } } traderStanding { trader { name } standing } offerUnlock { trader { name } level item { name } } }
    trader { name }
    map { normalizedName }
    taskRequirements { task { id name } status }
    traderRequirements { trader { name } requirementType value }
    objectives {
      id type description optional
      maps { normalizedName }
      ... on TaskObjectiveBasic { ${ZONES} ${KEYS} }
      ... on TaskObjectiveItem { count foundInRaid items { id name shortName } ${ZONES} ${KEYS} }
      ... on TaskObjectiveMark { markerItem { name } ${ZONES} ${KEYS} }
      ... on TaskObjectiveQuestItem { count questItem { name } ${ZONES} ${KEYS} }
      ... on TaskObjectiveBuildItem { item { name } }
      ... on TaskObjectiveShoot { count ${ZONES} ${KEYS} }
      ... on TaskObjectiveExtract { count ${KEYS} }
      ... on TaskObjectiveUseItem { count items: useAny { id name shortName } ${ZONES} ${KEYS} }
    }
  }`;
}

function mapsFragment(gameMode) {
  return `maps(lang: fr, gameMode: ${gameMode}) {
    id name normalizedName
    extracts { id name faction position { x y z } switches { name } transferItem { count item { id name shortName } } }
    transits { description position { x y z } }
    spawns { position { x y z } sides categories }
  }`;
}

export const TASKS_QUERY = gameMode => `{ ${tasksFragment(gameMode)} }`;
export const MAPS_QUERY = gameMode => `{ ${mapsFragment(gameMode)} }`;

/** Retire récursivement les éléments null des tableaux (GraphQL remplace une erreur par null). */
function dropNulls(v) {
  if (Array.isArray(v)) return v.filter(x => x != null).map(dropNulls);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = dropNulls(x);
    return out;
  }
  return v;
}

/**
 * Données utilisables même si l'API a renvoyé des éléments null (réponse partielle) :
 * éléments null retirés, quêtes sans id/nom et cartes sans normalizedName écartées,
 * prérequis sans quête retirés. Appliqué aux données fraîches et au cache.
 */
export function sanitizeData({ tasks, maps }) {
  const t = (Array.isArray(tasks) ? dropNulls(tasks) : [])
    .filter(x => x && typeof x === 'object' && x.id && x.name)
    .map(x => ({ ...x, taskRequirements: (x.taskRequirements || []).filter(r => r?.task?.id) }));
  const m = (Array.isArray(maps) ? dropNulls(maps) : [])
    .filter(x => x && typeof x === 'object' && x.normalizedName);
  return { tasks: t, maps: m };
}

function readCache(storage, gameMode) {
  try {
    const raw = storage.getItem(cacheKey(gameMode));
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (c && c.gameMode === gameMode && Array.isArray(c.tasks) && Number.isFinite(c.fetchedAt)) {
      return { ...c, ...sanitizeData(c) };
    }
  } catch { /* cache illisible */ }
  return null;
}

async function fetchRemote(fetchFn, gameMode, signal) {
  const query = `{ ${tasksFragment(gameMode)} ${mapsFragment(gameMode)} }`;
  const res = await fetchFn(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json || !json.data || !Array.isArray(json.data.tasks)) throw new Error('Réponse invalide');
  const partial = Boolean(json.errors) || !Array.isArray(json.data.maps);
  return { ...sanitizeData(json.data), partial };
}

/** Requête + lecture de la réponse, abandonnées après `ms` (repli sur le cache). */
function fetchWithTimeout(fetchFn, gameMode, ms) {
  const ctl = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ctl.abort(); reject(new Error('Délai dépassé')); }, ms);
  });
  return Promise.race([fetchRemote(fetchFn, gameMode, ctl.signal), timeout]).finally(() => clearTimeout(timer));
}

export async function loadData({
  gameMode, fetchFn = globalThis.fetch?.bind(globalThis), storage = globalThis.localStorage, now = Date.now(),
  timeoutMs = TIMEOUT_MS,
}) {
  const cache = readCache(storage, gameMode);
  if (cache && now - cache.fetchedAt < TTL_MS) {
    return { tasks: cache.tasks, maps: cache.maps || [], fetchedAt: cache.fetchedAt, stale: false };
  }
  try {
    const { tasks, maps, partial } = await fetchWithTimeout(fetchFn, gameMode, timeoutMs);
    // Réponse partielle sans aucune quête lisible : le cache (même périmé) vaut mieux.
    if (partial && !tasks.length && cache) throw new Error('Réponse vide');
    if (partial) return { tasks, maps, fetchedAt: now, stale: false, partial: true };
    try {
      storage.setItem(cacheKey(gameMode), JSON.stringify({ tasks, maps, fetchedAt: now, gameMode }));
    } catch { /* quota: on continue sans cache */ }
    return { tasks, maps, fetchedAt: now, stale: false };
  } catch {
    if (cache) return { tasks: cache.tasks, maps: cache.maps || [], fetchedAt: cache.fetchedAt, stale: true };
    throw new Error('API injoignable');
  }
}
