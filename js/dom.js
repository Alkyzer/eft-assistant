/**
 * Petit utilitaire de création d'éléments. Toutes les chaînes passent par
 * des nœuds texte ou `textContent` : jamais de `innerHTML` avec des données.
 *
 * h('button', { class: 'btn', onclick: fn, 'aria-pressed': 'true' }, 'Texte', autreNoeud)
 * Propriétés spéciales : `class`, `text`, `value`, `on<event>`.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') value = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  if (value !== undefined) el.value = value;
  return el;
}

/** Comparaison insensible à la casse et aux accents. */
export const fold = s => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Cartes visées par un objectif (repli : carte de la quête). */
export function objectiveMaps(task, o) {
  const m = (o.maps || []).map(x => x.normalizedName);
  if (m.length) return m;
  return task.map?.normalizedName ? [task.map.normalizedName] : [];
}

const pad = n => String(n).padStart(2, '0');
/** « Données du JJ/MM HH:MM » + mentions hors ligne / incomplètes / démo. */
export function dataLabel(data) {
  if (!data) return '';
  if (data.demo) return 'Données de démonstration';
  const d = new Date(data.fetchedAt);
  let s = `Données du ${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (data.stale) s += ' (hors ligne)';
  if (data.partial) s += ' (incomplètes)';
  if (data.source === 'json') s += ' (source : tarkov.dev JSON)';
  return s;
}
