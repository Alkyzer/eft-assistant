/**
 * Logique des quêtes (fonctions pures, aucune mutation des entrées).
 *
 * `tasksById` : une `Map` id → quête (recommandé) ou un objet simple id → quête.
 * Les deux sont acceptés partout.
 */

const lookup = (tasksById, id) => (tasksById instanceof Map ? tasksById.get(id) : tasksById?.[id]);

const requires = (req, state) => Boolean(req?.task?.id) && Array.isArray(req.status) && req.status.includes(state);
// Exigence « terminer » (éventuellement « terminer ou échouer »).
const needsComplete = req => requires(req, 'complete');
// Exigence d'échec seul = choix exclusif (l'app ne suit pas les quêtes échouées).
const isExclusive = req => requires(req, 'failed') && !requires(req, 'complete');

/** Clé d'un marchand pour `settings.loyalty` : son id, à défaut son nom. */
export const traderKey = trader => trader?.id || trader?.name || '';

// Exigence de niveau de fidélité : « loyaltyLevel » (app/JSON converti) ou « level » (GraphQL, overlay).
const isLoyaltyReq = r => r?.requirementType === 'loyaltyLevel' || r?.requirementType === 'level';

/** Niveau de fidélité (1–4) saisi dans les Réglages pour ce marchand ; 1 par défaut. */
export function loyaltyOf(progress, trader) {
  const l = progress?.settings?.loyalty;
  if (!l || typeof l !== 'object') return 1;
  const v = (trader?.id && l[trader.id]) ?? (trader?.name && l[trader.name]);
  return Number.isFinite(v) ? v : 1;
}

/**
 * Niveau minimum déduit des quêtes terminées : le plus haut LL exigé chez ce marchand
 * par une quête déjà faite (1 si aucune). `tasksById` : Map ou objet id → quête.
 */
export function minLoyaltyFromQuests(progress, trader, tasksById) {
  let min = 1;
  for (const id of progress?.completed || []) {
    for (const r of lookup(tasksById, id)?.traderRequirements || []) {
      if (!isLoyaltyReq(r) || !r.trader) continue;
      const same = (trader?.id && r.trader.id === trader.id) || (trader?.name && r.trader.name === trader.name);
      const need = Number(r.value);
      if (same && Number.isFinite(need) && need > min) min = need;
    }
  }
  return min;
}

/** Niveau de fidélité effectif : max(réglage, minimum déduit des quêtes terminées). */
export function effectiveLoyalty(progress, trader, tasksById) {
  return Math.max(loyaltyOf(progress, trader), tasksById ? minLoyaltyFromQuests(progress, trader, tasksById) : 1);
}

/** Premier niveau de fidélité manquant, ou null. */
function missingLoyalty(task, progress, tasksById) {
  for (const r of task.traderRequirements || []) {
    if (!isLoyaltyReq(r) || !r.trader) continue;
    const need = Number(r.value);
    if (Number.isFinite(need) && effectiveLoyalty(progress, r.trader, tasksById) < need) return { need, name: r.trader.name ?? r.trader.id ?? '?' };
  }
  return null;
}

/** Marchands présents dans les données (donneurs de quêtes et exigences), triés par nom. */
export function traderList(tasks) {
  const byKey = new Map();
  const add = t => { const k = traderKey(t); if (k && !byKey.has(k)) byKey.set(k, { key: k, name: t.name ?? k }); };
  for (const t of tasks || []) {
    if (t?.trader) add(t.trader);
    for (const r of t?.traderRequirements || []) if (r?.trader) add(r.trader);
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export function questState(task, progress, tasksById, { ignoreLoyalty = false } = {}) {
  const done = new Set(progress.completed);
  if (done.has(task.id)) return { state: 'done', reason: '' };
  const { level, faction } = progress.settings;
  if (task.factionName && task.factionName !== 'Any' && task.factionName !== faction) {
    return { state: 'blocked', reason: `Réservée aux ${task.factionName}` };
  }
  if (task.minPlayerLevel > level) {
    return { state: 'blocked', reason: `Niveau ${task.minPlayerLevel} requis` };
  }
  const ll = ignoreLoyalty ? null : missingLoyalty(task, progress, tasksById);
  if (ll) return { state: 'blocked', reason: `LL ${ll.need} requis chez ${ll.name}` };
  let exclusive = null;
  for (const req of task.taskRequirements || []) {
    if (!req?.task?.id) continue;
    const name = req.task?.name ?? lookup(tasksById, req.task?.id)?.name ?? req.task?.id;
    if (isExclusive(req)) {
      const reason = `Choix exclusif avec « ${name} »`;
      if (done.has(req.task.id)) return { state: 'blocked', reason };
      exclusive ||= { state: 'exclusive', reason };
    } else if (needsComplete(req) && !done.has(req.task.id)) {
      return { state: 'blocked', reason: `Terminer « ${name} » d'abord` };
    }
  }
  return exclusive || { state: 'available', reason: '' };
}

/** Aucun niveau de fidélité n'a jamais été saisi dans les Réglages. */
export const loyaltyUnset = progress => {
  const l = progress?.settings?.loyalty;
  return !l || typeof l !== 'object' || Object.keys(l).length === 0;
};

/**
 * Nombre de quêtes bloquées uniquement par un niveau de fidélité, si `settings.loyalty`
 * n'a jamais été saisi ; 0 sinon (pas de bandeau à afficher).
 */
export function loyaltyHintCount(tasks, progress, tasksById) {
  if (!loyaltyUnset(progress)) return 0;
  let n = 0;
  for (const t of tasks || []) {
    const st = questState(t, progress, tasksById);
    if (st.state !== 'blocked' || !st.reason.startsWith('LL ')) continue;
    const without = questState(t, progress, tasksById, { ignoreLoyalty: true }).state;
    if (without === 'available' || without === 'exclusive') n++;
  }
  return n;
}

export function completeWithPrereqs(id, progress, tasksById) {
  const done = new Set(progress.completed);
  const visit = tid => {
    if (done.has(tid)) return;
    done.add(tid);
    for (const req of lookup(tasksById, tid)?.taskRequirements || []) {
      if (needsComplete(req)) visit(req.task.id);
    }
  };
  visit(id);
  return { ...progress, completed: [...done] };
}

export function uncomplete(id, progress, tasks) {
  const list = tasks instanceof Map ? [...tasks.values()] : Array.isArray(tasks) ? tasks : Object.values(tasks || {});
  const removed = new Set([id]);
  const done = new Set(progress.completed);
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of list) {
      if (removed.has(t.id) || !done.has(t.id)) continue;
      if ((t.taskRequirements || []).some(r => needsComplete(r) && removed.has(r.task.id))) {
        removed.add(t.id);
        changed = true;
      }
    }
  }
  return { ...progress, completed: progress.completed.filter(x => !removed.has(x)) };
}

const objectiveMaps = (task, o) => {
  const m = (o.maps || []).map(x => x?.normalizedName).filter(Boolean);
  if (m.length) return m;
  return task.map?.normalizedName ? [task.map.normalizedName] : [];
};

const isActionable = state => state === 'available' || state === 'exclusive';

export function mapScores(tasks, progress, tasksById) {
  const byMap = new Map();
  const unlocks = new Map(); // id → nombre de quêtes dont il est prérequis direct
  for (const t of tasks) {
    for (const r of t.taskRequirements || []) {
      if (needsComplete(r)) unlocks.set(r.task.id, (unlocks.get(r.task.id) || 0) + 1);
    }
  }
  for (const t of tasks) {
    if (!isActionable(questState(t, progress, tasksById).state)) continue;
    const objs = (t.objectives || []).filter(o => o && !o.optional);
    const perMap = new Map();
    for (const o of objs) {
      for (const m of new Set(objectiveMaps(t, o))) perMap.set(m, (perMap.get(m) || 0) + 1);
    }
    for (const [m, n] of perMap) {
      const e = byMap.get(m) || { map: m, count: 0, tasks: [], unlocked: 0 };
      e.count += n + (objs.length > 0 && n === objs.length ? 2 : 0);
      e.tasks.push(t);
      e.unlocked += unlocks.get(t.id) || 0;
      byMap.set(m, e);
    }
  }
  return [...byMap.values()]
    .sort((a, b) => b.count - a.count || b.unlocked - a.unlocked || a.map.localeCompare(b.map))
    .map(({ map, count, tasks: ts }) => ({ map, count, tasks: ts }));
}

// Choix exclusif fermé : une quête exclusive avec celle-ci est déjà terminée.
const isClosed = (task, done) => (task.taskRequirements || []).some(r => isExclusive(r) && done.has(r.task.id));

const sameItems = (a, b) => {
  const ids = x => (x.items || []).map(i => i.id).sort().join('|');
  return ids(a) === ids(b);
};

const MAX_ALT_NAMES = 4;
/** « un parmi : A, B, C » (liste tronquée au-delà de quelques noms). */
export function oneOf(names, label = 'un parmi') {
  const list = [...new Set(names)];
  if (list.length <= 1) return list[0] ?? '';
  const shown = list.slice(0, MAX_ALT_NAMES).join(', ');
  const more = list.length > MAX_ALT_NAMES ? ` … (+${list.length - MAX_ALT_NAMES})` : '';
  return `${label} : ${shown}${more}`;
}

/**
 * Objets FIR à garder.
 * - « trouver en raid N × X » (findItem) et « remettre N × X » (giveItem) sont deux objectifs
 *   de la même quête : on ne compte que la remise (sauf findItem sans remise jumelle).
 * - `items` d'un objectif = alternatives : une seule ligne « un parmi : A, B ».
 * - Les quêtes fermées par un choix exclusif déjà fait sont ignorées.
 */
export function firNeeds(tasks, progress) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const done = new Set(progress.completed);
  const acc = new Map();
  for (const t of tasks) {
    if (done.has(t.id) || isClosed(t, done)) continue;
    if (t.factionName && t.factionName !== 'Any' && t.factionName !== progress.settings.faction) continue;
    const available = isActionable(questState(t, progress, byId).state);
    const objs = (t.objectives || []).filter(o => o && o.foundInRaid === true && !o.optional);
    for (const o of objs) {
      if (o.type === 'findItem' && objs.some(g => g.type === 'giveItem' && sameItems(g, o))) continue;
      const items = (o.items || []).filter(i => i?.id);
      if (!items.length) continue;
      const key = items.map(i => i.id).sort().join('|');
      const item = items.length === 1 ? items[0] : { id: key, name: oneOf(items.map(i => i.name), 'Un parmi') };
      const e = acc.get(key) || { item, count: 0, tasks: [], urgent: false, alternatives: items.length > 1 ? items : null };
      e.count += o.count ?? 1;
      if (!e.tasks.includes(t.name)) e.tasks.push(t.name);
      if (available) e.urgent = true;
      acc.set(key, e);
    }
  }
  return [...acc.values()].sort(
    (a, b) => Number(b.urgent) - Number(a.urgent) || String(a.item.name).localeCompare(String(b.item.name), 'fr'),
  );
}

// Objets à apporter DANS le raid (les objets remis au marchand restent au menu).
const BRING_TYPES = new Set(['plantItem', 'mark', 'useItem']);

/**
 * « À emporter » pour un raid sur `map` : clés et objets des objectifs obligatoires de cette carte.
 * Un groupe de clés (ou une liste d'objets) = alternatives → « une parmi : A, B ».
 */
export function toBring(tasks, map) {
  const out = new Set();
  for (const t of tasks || []) {
    for (const o of t?.objectives || []) {
      if (!o || o.optional || !objectiveMaps(t, o).includes(map)) continue;
      for (const group of o.requiredKeys || []) {
        const names = (group || []).map(k => k?.name).filter(Boolean);
        if (names.length) out.add(oneOf(names, 'une parmi'));
      }
      if (!BRING_TYPES.has(o.type)) continue;
      const items = (o.items || []).map(i => i?.name).filter(Boolean);
      if (items.length) out.add(oneOf(items, 'un parmi'));
      if (o.markerItem?.name) out.add(o.markerItem.name);
      if (o.item?.name) out.add(o.item.name);
    }
  }
  return [...out];
}
