/**
 * Logique des quêtes (fonctions pures, aucune mutation des entrées).
 *
 * `tasksById` : une `Map` id → quête (recommandé) ou un objet simple id → quête.
 * Les deux sont acceptés partout.
 */

const lookup = (tasksById, id) => (tasksById instanceof Map ? tasksById.get(id) : tasksById?.[id]);

const requires = (req, state) => Array.isArray(req.status) && req.status.includes(state);
// Exigence « terminer » (éventuellement « terminer ou échouer »).
const needsComplete = req => requires(req, 'complete');
// Exigence d'échec seul = choix exclusif (l'app ne suit pas les quêtes échouées).
const isExclusive = req => requires(req, 'failed') && !requires(req, 'complete');

export function questState(task, progress, tasksById) {
  const done = new Set(progress.completed);
  if (done.has(task.id)) return { state: 'done', reason: '' };
  const { level, faction } = progress.settings;
  if (task.factionName && task.factionName !== 'Any' && task.factionName !== faction) {
    return { state: 'blocked', reason: `Réservée aux ${task.factionName}` };
  }
  if (task.minPlayerLevel > level) {
    return { state: 'blocked', reason: `Niveau ${task.minPlayerLevel} requis` };
  }
  let exclusive = null;
  for (const req of task.taskRequirements || []) {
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
  const m = (o.maps || []).map(x => x.normalizedName);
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
    const objs = (t.objectives || []).filter(o => !o.optional);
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

export function firNeeds(tasks, progress) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const done = new Set(progress.completed);
  const acc = new Map();
  for (const t of tasks) {
    if (done.has(t.id)) continue;
    if (t.factionName && t.factionName !== 'Any' && t.factionName !== progress.settings.faction) continue;
    const available = isActionable(questState(t, progress, byId).state);
    for (const o of t.objectives || []) {
      if (o.foundInRaid !== true || o.optional) continue;
      for (const item of o.items || []) {
        const e = acc.get(item.id) || { item, count: 0, tasks: [], urgent: false };
        e.count += o.count ?? 1;
        if (!e.tasks.includes(t.name)) e.tasks.push(t.name);
        if (available) e.urgent = true;
        acc.set(item.id, e);
      }
    }
  }
  return [...acc.values()].sort(
    (a, b) => Number(b.urgent) - Number(a.urgent) || a.item.name.localeCompare(b.item.name, 'fr'),
  );
}

const BRING_TYPES = new Set(['plantItem', 'mark', 'giveItem']);

export function toBring(tasksOnMap) {
  const out = new Set();
  for (const t of tasksOnMap) {
    for (const o of t.objectives || []) {
      for (const group of o.requiredKeys || []) for (const k of group) out.add(k.name);
      if (BRING_TYPES.has(o.type) && !o.foundInRaid) {
        for (const i of o.items || []) out.add(i.name);
        if (o.markerItem?.name) out.add(o.markerItem.name);
        if (o.item?.name) out.add(o.item.name);
      }
    }
  }
  return [...out];
}
