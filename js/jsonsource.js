/**
 * Source de secours : les fichiers JSON de json.tarkov.dev (ceux qu'utilise le site tarkov.dev),
 * quand l'API GraphQL est indisponible.
 *
 * Dans ces fichiers, les références sont des id nus et les textes des clés de traduction.
 * `convertJsonData` (pure, testable) les résout et produit EXACTEMENT la forme renvoyée par
 * TASKS_QUERY / MAPS_QUERY (voir api.js). Traduction par simple dictionnaire :
 * français → anglais → la clé elle-même (comme tarkov.dev).
 */

export const JSON_BASE = 'https://json.tarkov.dev/';

/** Fichiers téléchargés ; `required: false` = une erreur donne un dictionnaire vide. */
export const JSON_PARTS = [
  { key: 'tasks', path: 'tasks', required: true },
  { key: 'maps', path: 'maps', required: true },
  { key: 'traders', path: 'traders', required: true },
  { key: 'tasks_fr', path: 'tasks_fr', required: true },
  { key: 'maps_fr', path: 'maps_fr', required: true },
  { key: 'traders_fr', path: 'traders_fr', required: false },
  { key: 'items_fr', path: 'items_fr', required: false },
  { key: 'tasks_en', path: 'tasks_en', required: false },
  { key: 'maps_en', path: 'maps_en', required: false },
  { key: 'traders_en', path: 'traders_en', required: false },
];

const values = x => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
const dictOf = part => (part && part.data && typeof part.data === 'object' ? part.data : {});

/** Traducteur : fr → en → clé. Les valeurs non textuelles sont rendues telles quelles. */
function translator(fr, en) {
  const p = dictOf(fr);
  const f = dictOf(en);
  return key => (typeof key === 'string' ? p[key] ?? f[key] ?? key : key);
}

// Le JSON dit « level » là où GraphQL (et l'app) disent « loyaltyLevel ».
const REQ_TYPE = { level: 'loyaltyLevel' };

// Types dont GraphQL expose `items` (TaskObjectiveItem, et useAny pour useItem).
const ITEM_TYPES = new Set(['giveItem', 'findItem', 'plantItem', 'sellItem']);

/**
 * Forme d'une carte (identique pour GraphQL — MAPS_QUERY — et pour ce secours JSON) :
 * ```
 * {
 *   id, name, normalizedName,
 *   extracts: [{ id, name, faction, position, switches: [{ name }], transferItem: { count, item: { id, name, shortName } } | null }],
 *   spawns: [{ position, sides, categories }],
 *   // Calques de raid (chaque tableau peut être vide ; un vieux cache peut ne pas les avoir) :
 *   transits: [{ description, map: { normalizedName } | null, position }],          // map = carte d'arrivée
 *   locks: [{ lockType: 'door'|'trunk'|…, key: { id, name, shortName } | null, needsPower, position }],
 *   bosses: [{ boss: { name, normalizedName }, spawnChance,                         // chances entre 0 et 1
 *              spawnLocations: [{ name, chance, positions? }],                      // positions : JSON seulement
 *              escorts: [{ boss: { name, normalizedName }, amount: [{ count, chance }] }] }],
 *   hazards: [{ hazardType: 'minefield'|'sniper'|…, name, position }],
 *   switches: [{ name, position }],                                                  // leviers / interrupteurs
 *   stationaryWeapons: [{ stationaryWeapon: { name, shortName } | null, position }],
 * }
 * ```
 * Positions : `{ x, y, z }` du jeu, ou null. Noms en français (maps_fr / items_fr), à défaut
 * anglais puis la clé brute.
 */
export function convertJsonData(raw) {
  const tasksData = raw?.tasks?.data;
  const mapsData = raw?.maps?.data;
  if (!tasksData || !tasksData.tasks) throw new Error('JSON tasks invalide');

  const tTask = translator(raw.tasks_fr, raw.tasks_en);
  const tMap = translator(raw.maps_fr, raw.maps_en);
  const tTrader = translator(raw.traders_fr, raw.traders_en);
  const itemsFr = dictOf(raw.items_fr);

  // Marchands : { id: { name: "<id> Nickname" } } (éventuellement sous data.traders).
  const tradersRaw = raw?.traders?.data?.traders ?? raw?.traders?.data ?? {};
  const traderName = new Map(values(tradersRaw).filter(x => x?.id).map(x => [x.id, tTrader(x.name)]));
  const trader = id => (id == null ? null : { id, name: traderName.get(id) ?? tTrader(`${id} Nickname`) });

  // Objets : nom français (items_fr) ; à défaut nom court, puis id.
  const item = id => {
    if (id == null) return null;
    const shortName = itemsFr[`${id} ShortName`];
    return { id, name: itemsFr[`${id} Name`] ?? shortName ?? id, shortName: shortName ?? itemsFr[`${id} Name`] ?? id };
  };
  const questItems = tasksData.questItems || {};
  const questItem = id => {
    if (id == null) return null;
    const q = questItems[id];
    const name = q?.name != null ? tTask(q.name) : itemsFr[`${id} Name`] ?? id;
    return { name };
  };

  const mapList = values(mapsData?.maps).filter(m => m && m.id);
  const mapNorm = new Map(mapList.map(m => [m.id, m.normalizedName]));
  const mapRef = id => (mapNorm.has(id) ? { normalizedName: mapNorm.get(id) } : null);

  const taskName = new Map(values(tasksData.tasks).filter(t => t?.id).map(t => [t.id, tTask(t.name)]));

  const keys = groups => (Array.isArray(groups)
    ? groups.map(g => values(g).map(k => (typeof k === 'string' ? { name: item(k).name } : k?.name ? { name: k.name } : null)))
    : undefined);

  const objective = o => {
    const out = {
      id: o.id,
      type: o.type,
      description: tTask(o.description),
      optional: Boolean(o.optional),
      maps: values(o.maps).map(mapRef),
    };
    if (o.count != null) out.count = o.count;
    if (o.foundInRaid != null) out.foundInRaid = o.foundInRaid;
    if (ITEM_TYPES.has(o.type) && Array.isArray(o.items)) out.items = o.items.map(item);
    if (o.type === 'useItem') out.items = values(o.useAny ?? o.items).map(item);
    if (o.type === 'buildWeapon' && o.item) out.item = { name: item(o.item).name };
    if (o.markerItem) out.markerItem = { name: item(o.markerItem).name };
    if (o.questItem) out.questItem = questItem(o.questItem);
    if (Array.isArray(o.zones)) {
      out.zones = o.zones.map(z => (z ? { map: mapRef(z.map), position: z.position ?? null } : null));
    }
    if (o.requiredKeys) out.requiredKeys = keys(o.requiredKeys);
    return out;
  };

  const rewards = r => ({
    items: values(r?.items).map(x => ({ count: x.count, item: x.item ? { name: item(x.item).name } : null })),
    traderStanding: values(r?.traderStanding).map(x => ({ trader: trader(x.trader), standing: x.standing })),
    offerUnlock: values(r?.offerUnlock).map(x => ({
      trader: trader(x.trader), level: x.level, item: x.item ? { name: item(x.item).name } : null,
    })),
  });

  const tasks = values(tasksData.tasks).filter(t => t && t.id).map(t => ({
    id: t.id,
    name: tTask(t.name),
    minPlayerLevel: t.minPlayerLevel,
    factionName: t.factionName,
    kappaRequired: Boolean(t.kappaRequired),
    wikiLink: t.wikiLink,
    experience: t.experience,
    finishRewards: rewards(t.finishRewards),
    trader: trader(t.trader),
    map: t.map ? mapRef(t.map) : null,
    // Quête requise inconnue : GraphQL renverrait null (retiré ensuite par sanitizeData).
    taskRequirements: values(t.taskRequirements).map(r => ({
      task: taskName.has(r.task) ? { id: r.task, name: taskName.get(r.task) } : null,
      status: r.status,
    })),
    traderRequirements: values(t.traderRequirements).map(r => ({
      trader: trader(r.trader), requirementType: REQ_TYPE[r.requirementType] ?? r.requirementType,
      compareMethod: r.compareMethod, value: r.value,
    })),
    objectives: values(t.objectives).filter(Boolean).map(objective),
  }));

  // Boss / escortes : data.mobs { id: { name: "<clé maps_fr>", normalizedName } }.
  const mobs = mapsData?.mobs && typeof mapsData.mobs === 'object' ? mapsData.mobs : {};
  const mob = id => ({ name: tMap(mobs[id]?.name ?? id), normalizedName: mobs[id]?.normalizedName ?? id });
  // Armes fixes : data.stationaryWeapons { id: { name: "<id> Name", shortName: "<id> ShortName" } }.
  const weapons = mapsData?.stationaryWeapons && typeof mapsData.stationaryWeapons === 'object' ? mapsData.stationaryWeapons : {};
  const weapon = id => (id == null ? null : {
    name: tMap(weapons[id]?.name ?? `${id} Name`),
    shortName: tMap(weapons[id]?.shortName ?? `${id} ShortName`),
  });
  const pos = p => p ?? null;

  const maps = mapList.map(m => {
    const switches = new Map(values(m.switches).filter(s => s?.id).map(s => [s.id, tMap(s.name)]));
    return {
      id: m.id,
      name: tMap(m.name),
      normalizedName: m.normalizedName,
      extracts: values(m.extracts).map(e => ({
        id: e.id,
        name: tMap(e.name),
        faction: e.faction,
        position: e.position ?? null,
        switches: values(e.switches).filter(id => switches.has(id)).map(id => ({ name: switches.get(id) })),
        transferItem: e.transferItem ? { count: e.transferItem.count, item: item(e.transferItem.item) } : null,
      })),
      transits: values(m.transits).filter(Boolean).map(x => ({
        description: tMap(x.description), map: mapRef(x.map), position: pos(x.position),
      })),
      spawns: values(m.spawns).map(s => ({ position: s.position ?? null, sides: s.sides, categories: s.categories })),
      locks: values(m.locks).filter(Boolean).map(x => ({
        lockType: x.lockType ?? null, key: item(x.key), needsPower: Boolean(x.needsPower), position: pos(x.position),
      })),
      bosses: values(m.bosses).filter(b => b?.mob).map(b => ({
        boss: mob(b.mob),
        spawnChance: b.spawnChance,
        spawnLocations: values(b.spawnLocations).filter(Boolean).map(l => ({
          name: tMap(l.name), chance: l.chance, positions: values(l.positions).filter(Boolean),
        })),
        escorts: values(b.escorts).filter(e => e?.mob).map(e => ({
          boss: mob(e.mob),
          amount: values(e.amount).filter(Boolean).map(a => ({ count: a.count, chance: a.chance })),
        })),
      })),
      hazards: values(m.hazards).filter(Boolean).map(x => ({
        hazardType: x.hazardType ?? null, name: tMap(x.name), position: pos(x.position),
      })),
      switches: values(m.switches).filter(Boolean).map(x => ({ name: tMap(x.name), position: pos(x.position) })),
      stationaryWeapons: values(m.stationaryWeapons).filter(Boolean).map(x => ({
        stationaryWeapon: weapon(x.stationaryWeapon), position: pos(x.position),
      })),
    };
  });

  return { tasks, maps };
}

/**
 * Télécharge les fichiers JSON (en parallèle) puis les convertit.
 * Pas de cache brut ici : seul le résultat converti est mis en cache (api.js).
 */
export async function loadFromJson({ gameMode, fetchFn = globalThis.fetch?.bind(globalThis), signal } = {}) {
  const get = async ({ path }) => {
    const res = await fetchFn(`${JSON_BASE}${gameMode}/${path}`, { headers: { Accept: 'application/json' }, signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  const parts = await Promise.all(JSON_PARTS.map(p => get(p).catch(err => {
    if (p.required) throw err;
    return { data: {} };
  })));
  const raw = Object.fromEntries(JSON_PARTS.map((p, i) => [p.key, parts[i]]));
  return convertJsonData(raw);
}
