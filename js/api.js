const ENDPOINT = 'https://api.tarkov.dev/graphql';
const TTL_MS = 6 * 3600 * 1000;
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
    extracts { id name faction position { x y z } switches { name } }
    transits { description position { x y z } }
    spawns { position { x y z } sides categories }
  }`;
}

export const TASKS_QUERY = gameMode => `{ ${tasksFragment(gameMode)} }`;
export const MAPS_QUERY = gameMode => `{ ${mapsFragment(gameMode)} }`;

function readCache(storage, gameMode) {
  try {
    const raw = storage.getItem(cacheKey(gameMode));
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (c && c.gameMode === gameMode && Array.isArray(c.tasks) && Number.isFinite(c.fetchedAt)) return c;
  } catch { /* cache illisible */ }
  return null;
}

async function fetchRemote(fetchFn, gameMode) {
  const query = `{ ${tasksFragment(gameMode)} ${mapsFragment(gameMode)} }`;
  const res = await fetchFn(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json || !json.data || !Array.isArray(json.data.tasks)) throw new Error('Réponse invalide');
  const partial = Boolean(json.errors) || !Array.isArray(json.data.maps);
  return { tasks: json.data.tasks, maps: Array.isArray(json.data.maps) ? json.data.maps : [], partial };
}

export async function loadData({ gameMode, fetchFn = globalThis.fetch?.bind(globalThis), storage = globalThis.localStorage, now = Date.now() }) {
  const cache = readCache(storage, gameMode);
  if (cache && now - cache.fetchedAt < TTL_MS) {
    return { tasks: cache.tasks, maps: cache.maps || [], fetchedAt: cache.fetchedAt, stale: false };
  }
  try {
    const { tasks, maps, partial } = await fetchRemote(fetchFn, gameMode);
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
