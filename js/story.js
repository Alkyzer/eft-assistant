/**
 * Chapitres d'histoire (overlay communautaire `storyChapters`) — logique pure.
 *
 * - Un chapitre est `done` quand tous ses objectifs principaux ouverts sont cochés ;
 *   `available` quand tous ses chapitres requis (`chapterRequirements`) sont `done` (ou s'il n'en a pas) ;
 *   `locked` sinon (`missing` : noms des chapitres requis non terminés).
 * - Choix exclusifs (`mutuallyExclusiveWith`) : cocher un objectif « ferme » les autres ;
 *   un objectif fermé ne peut pas être coché et ne compte pas comme manquant. Décocher le rouvre.
 * - Textes : français de data/story-fr.json, sinon anglais de l'overlay marqué VO
 *   (l'overlay peut être plus récent que la traduction).
 * Progression : `progress.story` = ids des objectifs cochés.
 */

export const STORY_FR_URL = 'data/story-fr.json';

const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const str = x => (typeof x === 'string' && x.trim() ? x : null);
const ids = x => (Array.isArray(x) ? x.filter(v => typeof v === 'string') : []);

function cleanObjective(o) {
  if (!isObj(o) || !str(o.id)) return null;
  return {
    id: o.id,
    type: o.type === 'optional' ? 'optional' : 'main',
    description: typeof o.description === 'string' ? o.description : '',
    ...(str(o.notes) ? { notes: o.notes } : {}),
    ...(str(o.endingId) ? { endingId: o.endingId } : {}),
    ...(ids(o.mutuallyExclusiveWith).length ? { mutuallyExclusiveWith: ids(o.mutuallyExclusiveWith) } : {}),
  };
}

/** Chapitres valides de l'overlay, triés par `order`. */
export function storyChapters(overlay) {
  const raw = overlay?.storyChapters;
  const list = Array.isArray(raw) ? raw : isObj(raw) ? Object.values(raw) : [];
  return list
    .filter(c => isObj(c) && str(c.id) && Array.isArray(c.objectives))
    .map(c => ({
      ...c,
      name: str(c.name) ?? c.id,
      order: typeof c.order === 'number' && Number.isFinite(c.order) ? c.order : Infinity,
      chapterRequirements: (Array.isArray(c.chapterRequirements) ? c.chapterRequirements : [])
        .filter(r => isObj(r) && str(r.id)),
      objectives: c.objectives.map(cleanObjective).filter(Boolean),
    }))
    .sort((a, b) => a.order - b.order);
}

/** Objectifs fermés : non cochés, avec un objectif exclusif coché. */
export function closedObjectives(chapter, done) {
  const closed = new Set();
  for (const o of chapter.objectives) {
    if (done.has(o.id)) continue;
    const others = new Set(o.mutuallyExclusiveWith || []);
    // Exclusivité symétrique même si un seul côté la déclare.
    for (const p of chapter.objectives) if (p.mutuallyExclusiveWith?.includes(o.id)) others.add(p.id);
    if ([...others].some(id => done.has(id))) closed.add(o.id);
  }
  return closed;
}

/** Objectifs principaux ouverts cochés / à faire. */
export function chapterProgress(chapter, done) {
  const closed = closedObjectives(chapter, done);
  const main = chapter.objectives.filter(o => o.type === 'main' && !closed.has(o.id));
  return { done: main.filter(o => done.has(o.id)).length, total: main.length };
}

const isDone = (chapter, done) => {
  const p = chapterProgress(chapter, done);
  return p.total > 0 && p.done === p.total;
};

/** Map id → { state: 'done'|'available'|'locked', missing: noms des chapitres requis non terminés }. */
export function chapterStates(chapters, done) {
  const byId = new Map(chapters.map(c => [c.id, c]));
  const out = new Map();
  for (const c of chapters) {
    if (isDone(c, done)) { out.set(c.id, { state: 'done', missing: [] }); continue; }
    const missing = c.chapterRequirements
      .filter(r => { const req = byId.get(r.id); return !req || !isDone(req, done); })
      .map(r => byId.get(r.id)?.name ?? str(r.name) ?? r.id);
    out.set(c.id, { state: missing.length ? 'locked' : 'available', missing });
  }
  return out;
}

/** Coche / décoche un objectif ; renvoie la même progression si rien ne change. */
export function toggleObjective(progress, chapter, objectiveId) {
  if (!chapter.objectives.some(o => o.id === objectiveId)) return progress;
  const story = Array.isArray(progress.story) ? progress.story : [];
  if (story.includes(objectiveId)) return { ...progress, story: story.filter(id => id !== objectiveId) };
  if (closedObjectives(chapter, new Set(story)).has(objectiveId)) return progress;
  return { ...progress, story: [...story, objectiveId] };
}

const pick = (fr, en) => (str(fr) ? { text: fr, vo: false } : str(en) ? { text: en, vo: true } : null);

/** Texte d'un objectif (+ note éventuelle) : `{ text, vo, note? }`. */
export function objectiveText(dict, o) {
  const t = pick(dict?.objectives?.[o.id], o.description) ?? { text: o.id, vo: true };
  if (o.notes) t.note = pick(dict?.objectiveNotes?.[o.id], o.notes);
  return t;
}

/** Textes d'un chapitre : name, description, activation, notes, rewards (null si absent de l'overlay). */
export function chapterText(dict, c) {
  const fr = isObj(dict?.chapters?.[c.id]) ? dict.chapters[c.id] : {};
  return {
    name: pick(fr.name, c.name) ?? { text: c.id, vo: true },
    description: str(c.description) ? pick(fr.description, c.description) : null,
    activation: str(c.activation?.summary) ? pick(fr.activation, c.activation.summary) : null,
    notes: str(c.notes) ? pick(fr.notes, c.notes) : null,
    rewards: str(c.rewards?.description) ? pick(fr.rewards, c.rewards.description) : null,
  };
}

/** Traduction française ; null en cas d'échec (l'onglet affiche alors l'anglais). */
export async function loadStoryFr({ fetchFn = globalThis.fetch?.bind(globalThis), url = STORY_FR_URL } = {}) {
  try {
    const res = await fetchFn(url);
    if (!res.ok) return null;
    const d = await res.json();
    return isObj(d) && isObj(d.objectives) ? d : null;
  } catch {
    return null;
  }
}
