/**
 * Corrections communautaires (TarkovTracker tarkov-data-overlay, MIT) appliquées aux données.
 *
 * L'overlay est en anglais et référence les objets par id ; `applyOverlay` (pure) le traduit
 * dans la forme de l'app (voir TASKS_QUERY dans api.js) en gardant les textes français :
 * - `tasks[id]` : corrections partielles (`traderRequirements`, `minPlayerLevel`, `objectives`,
 *   `taskRequirements`, `experience`, `finishRewards`, `wikiLink`) ; `disabled: true` retire la quête ;
 * - `modes[gameMode].tasks` : corrections propres au mode, appliquées ensuite ;
 * - `tasksAdd` : quêtes ajoutées si elles ont la forme attendue (quêtes de prestige ignorées).
 * Le nom (`name`) et les descriptions d'objectifs déjà connus restent en français.
 */

export const OVERLAY_URL = 'https://raw.githubusercontent.com/MiwiDots/tarkov-data-overlay/main/dist/overlay.json';
export const VENDORED_OVERLAY_URL = 'data/overlay.json';
const REMOTE_TIMEOUT_MS = 8000;

const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const list = x => (Array.isArray(x) ? x : isObj(x) ? Object.values(x) : []);
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function isOverlay(o) {
  return isObj(o) && (o.tasks === undefined || isObj(o.tasks)) && (isObj(o.tasks) || isObj(o.modes) || o.tasksAdd != null);
}

/** Dictionnaires id → noms français tirés des données. */
function dictionaries(tasks, maps) {
  const traders = new Map();
  const items = new Map();
  const addTrader = t => { if (t?.id && t.name && !traders.has(t.id)) traders.set(t.id, t.name); };
  for (const t of tasks) {
    addTrader(t.trader);
    for (const r of t.traderRequirements || []) addTrader(r?.trader);
    for (const r of t.finishRewards?.traderStanding || []) addTrader(r?.trader);
    for (const r of t.finishRewards?.offerUnlock || []) addTrader(r?.trader);
    for (const o of t.objectives || []) {
      for (const i of o?.items || []) if (i?.id && i.name && !items.has(i.id)) items.set(i.id, i);
    }
  }
  const mapIds = new Map(maps.filter(m => m?.id && m.normalizedName).map(m => [m.id, m.normalizedName]));
  const taskNames = new Map(tasks.map(t => [t.id, t.name]));
  return { traders, items, mapIds, taskNames };
}

function converters(dict) {
  const trader = t => (t ? { ...(t.id ? { id: t.id } : {}), name: dict.traders.get(t.id) ?? t.name ?? t.id ?? '?' } : null);
  // Carte : id connu → normalizedName des données ; sinon nom anglais « slugifié » (« Ground Zero » → ground-zero).
  const mapRef = m => {
    if (!m) return null;
    const n = dict.mapIds.get(m.id) ?? m.normalizedName ?? (m.name ? slug(m.name) : null);
    return n ? { normalizedName: n } : null;
  };
  const item = i => {
    const fr = i?.id ? dict.items.get(i.id) : null;
    return { id: i?.id, name: fr?.name ?? i?.name ?? i?.id, shortName: fr?.shortName ?? i?.shortName ?? i?.name ?? i?.id };
  };
  const traderReq = r => ({
    trader: trader(r.trader),
    requirementType: r.requirementType === 'level' ? 'loyaltyLevel' : r.requirementType,
    ...(r.compareMethod ? { compareMethod: r.compareMethod } : {}),
    value: r.value,
  });
  const taskReq = r => {
    const id = r?.task?.id;
    if (!id || !dict.taskNames.has(id)) return null; // quête inconnue (ou désactivée) : exigence retirée (filter(Boolean)), donc considérée comme remplie
    return { task: { id, name: dict.taskNames.get(id) }, status: Array.isArray(r.status) ? r.status : ['complete'] };
  };
  // Champs d'objectif compris par l'app ; les autres (usingWeapon, exitStatus…) sont ignorés.
  const objectiveFields = p => {
    const out = {};
    if (num(p.count) !== undefined) out.count = p.count;
    if (typeof p.foundInRaid === 'boolean') out.foundInRaid = p.foundInRaid;
    if (typeof p.optional === 'boolean') out.optional = p.optional;
    if (Array.isArray(p.maps)) out.maps = p.maps.map(mapRef).filter(Boolean);
    if (Array.isArray(p.zones)) {
      out.zones = p.zones.filter(Boolean).map(z => ({ map: mapRef(z.map), position: z.position ?? null }));
    }
    if (Array.isArray(p.items)) out.items = p.items.filter(Boolean).map(item);
    return out;
  };
  const newObjective = p => ({
    id: p.id, type: p.type, description: typeof p.description === 'string' ? p.description : '',
    optional: Boolean(p.optional), maps: [], ...objectiveFields(p),
  });
  const reward = r => {
    const out = {};
    if (Array.isArray(r.items)) {
      out.items = r.items.filter(x => x?.item).map(x => ({ count: x.count, item: { id: x.item.id, name: item(x.item).name } }));
    }
    if (Array.isArray(r.traderStanding)) {
      out.traderStanding = r.traderStanding.filter(Boolean).map(x => ({ trader: trader(x.trader), standing: x.standing }));
    }
    if (Array.isArray(r.offerUnlock)) {
      out.offerUnlock = r.offerUnlock.filter(Boolean).map(x => ({
        trader: trader(x.trader), level: x.level, item: x.item ? { name: item(x.item).name } : null,
      }));
    }
    return out;
  };
  return { trader, mapRef, traderReq, taskReq, objectiveFields, newObjective, reward };
}

function patchObjectives(current, patch, c) {
  const objs = current || [];
  if (Array.isArray(patch)) {
    // Liste complète : texte français conservé pour les objectifs déjà connus.
    return patch.filter(p => p?.id).map(p => {
      const old = objs.find(o => o?.id === p.id);
      return old ? { ...old, ...c.objectiveFields(p) } : c.newObjective(p);
    });
  }
  if (!isObj(patch)) return objs;
  const out = objs.map(o => (o?.id && isObj(patch[o.id]) ? { ...o, ...c.objectiveFields(patch[o.id]) } : o));
  const known = new Set(objs.map(o => o?.id));
  for (const [id, p] of Object.entries(patch)) {
    if (!known.has(id) && isObj(p) && p.type) out.push(c.newObjective({ ...p, id }));
  }
  return out;
}

function patchTask(task, p, c) {
  if (!isObj(p)) return task;
  const t = { ...task };
  if (Array.isArray(p.traderRequirements)) t.traderRequirements = p.traderRequirements.filter(r => r?.trader).map(c.traderReq);
  if (num(p.minPlayerLevel) !== undefined) t.minPlayerLevel = p.minPlayerLevel;
  if (num(p.experience) !== undefined) t.experience = p.experience;
  if (typeof p.wikiLink === 'string') t.wikiLink = p.wikiLink;
  if (typeof p.name === 'string' && !t.name) t.name = p.name; // nom français conservé
  if (Array.isArray(p.taskRequirements)) t.taskRequirements = p.taskRequirements.map(c.taskReq).filter(Boolean);
  if (p.objectives !== undefined) t.objectives = patchObjectives(t.objectives, p.objectives, c);
  if (isObj(p.finishRewards)) {
    const base = t.finishRewards || { items: [], traderStanding: [], offerUnlock: [] };
    t.finishRewards = { ...base, ...c.reward(p.finishRewards) };
  }
  return t;
}

function addedTask(a, c) {
  if (!isObj(a) || a.requiredPrestige != null) return null;
  if (typeof a.id !== 'string' || typeof a.name !== 'string' || !a.trader || !Array.isArray(a.objectives)) return null;
  return {
    id: a.id,
    name: a.name,
    minPlayerLevel: num(a.minPlayerLevel) ?? 1,
    factionName: typeof a.factionName === 'string' ? a.factionName : 'Any',
    kappaRequired: Boolean(a.kappaRequired),
    wikiLink: typeof a.wikiLink === 'string' ? a.wikiLink : undefined,
    experience: num(a.experience) ?? 0,
    finishRewards: { items: [], traderStanding: [], offerUnlock: [], ...(isObj(a.finishRewards) ? c.reward(a.finishRewards) : {}) },
    trader: c.trader(a.trader),
    map: a.map ? c.mapRef(a.map) : null,
    taskRequirements: list(a.taskRequirements).map(c.taskReq).filter(Boolean),
    traderRequirements: list(a.traderRequirements).filter(r => r?.trader).map(c.traderReq),
    objectives: a.objectives.filter(o => o?.id && o.type).map(c.newObjective),
  };
}

/**
 * Applique l'overlay aux données ({ tasks, maps, ...autres champs conservés }). Pure.
 * `gameMode` ('regular' | 'pve') choisit les corrections propres au mode.
 */
export function applyOverlay(data, overlay, { gameMode } = {}) {
  if (!data || !isOverlay(overlay)) return data;
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  const maps = Array.isArray(data.maps) ? data.maps : [];
  const common = isObj(overlay.tasks) ? overlay.tasks : {};
  const byMode = isObj(overlay.modes?.[gameMode]?.tasks) ? overlay.modes[gameMode].tasks : {};
  const disabled = id => common[id]?.disabled === true || byMode[id]?.disabled === true;

  const kept = tasks.filter(t => !disabled(t.id));
  const dict = dictionaries(kept, maps);
  const c = converters(dict);
  const gone = new Set(tasks.filter(t => disabled(t.id)).map(t => t.id));

  let out = kept.map(t => {
    let x = patchTask(t, common[t.id], c);
    x = patchTask(x, byMode[t.id], c);
    if (gone.size && (x.taskRequirements || []).some(r => gone.has(r?.task?.id))) {
      x = { ...x, taskRequirements: x.taskRequirements.filter(r => !gone.has(r?.task?.id)) };
    }
    return x;
  });

  const ids = new Set(out.map(t => t.id));
  for (const a of list(overlay.tasksAdd)) {
    const t = addedTask(a, c);
    if (t && !ids.has(t.id) && !disabled(t.id)) { out = [...out, t]; ids.add(t.id); }
  }
  return { ...data, tasks: out, maps };
}

/** L'overlay `a` est-il plus récent que `b` (`$meta.generated`) ? */
export function isNewerOverlay(a, b) {
  const ta = Date.parse(a?.$meta?.generated);
  if (!Number.isFinite(ta)) return false;
  const tb = Date.parse(b?.$meta?.generated);
  return !Number.isFinite(tb) || ta > tb;
}

async function fetchOverlay(fetchFn, url, signal) {
  const res = await fetchFn(url, { headers: { Accept: 'application/json' }, ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const o = await res.json();
  if (!isOverlay(o)) throw new Error('Overlay invalide');
  return o;
}

/** Copie embarquée (data/overlay.json). Lève en cas d'échec. */
export function loadVendoredOverlay({ fetchFn = globalThis.fetch?.bind(globalThis), url = VENDORED_OVERLAY_URL } = {}) {
  return fetchOverlay(fetchFn, url);
}

/** Version en ligne, abandonnée après `timeoutMs`. Lève en cas d'échec. */
export function loadRemoteOverlay({ fetchFn = globalThis.fetch?.bind(globalThis), timeoutMs = REMOTE_TIMEOUT_MS, url = OVERLAY_URL } = {}) {
  const ctl = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ctl.abort(); reject(new Error('Délai dépassé')); }, timeoutMs);
  });
  return Promise.race([fetchOverlay(fetchFn, url, ctl.signal), timeout]).finally(() => clearTimeout(timer));
}

/** Overlay en ligne, sinon copie embarquée, sinon null (jamais d'exception). */
export async function loadOverlay({ fetchFn = globalThis.fetch?.bind(globalThis), timeoutMs } = {}) {
  try {
    return await loadRemoteOverlay({ fetchFn, timeoutMs });
  } catch {
    try { return await loadVendoredOverlay({ fetchFn }); } catch { return null; }
  }
}
