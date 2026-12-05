const KEY = 'eft-assistant:v1';
const PREFIX = 'EFT1:';

export function defaultProgress() {
  return { completed: [], story: [], settings: { level: 1, faction: 'USEC', gameMode: 'regular', loyalty: {} } };
}

export const MIN_LOYALTY = 1;
export const MAX_LOYALTY = 4;

/** Niveaux de fidélité par marchand (clé : id, à défaut nom) : entiers 1–4, le reste est ignoré. */
function normalizeLoyalty(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    out[k] = Math.min(MAX_LOYALTY, Math.max(MIN_LOYALTY, Math.round(v)));
  }
  return out;
}

function normalize(raw) {
  const d = defaultProgress();
  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  // `story` et `settings.loyalty` sont absents des sauvegardes et codes v1 : valeurs par défaut.
  return {
    completed: raw.completed.filter(x => typeof x === 'string'),
    story: Array.isArray(raw.story) ? raw.story.filter(x => typeof x === 'string') : [],
    settings: {
      level: Number.isFinite(s.level) ? s.level : d.settings.level,
      faction: s.faction === 'BEAR' || s.faction === 'USEC' ? s.faction : d.settings.faction,
      gameMode: s.gameMode === 'pve' || s.gameMode === 'regular' ? s.gameMode : d.settings.gameMode,
      loyalty: normalizeLoyalty(s.loyalty),
    },
  };
}

function isShape(o) {
  return o !== null && typeof o === 'object' && Array.isArray(o.completed);
}

export function exportCode(p) {
  const bytes = new TextEncoder().encode(JSON.stringify(p));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return PREFIX + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function importCode(code) {
  try {
    if (typeof code !== 'string') throw new Error();
    const trimmed = code.trim();
    if (!trimmed.startsWith(PREFIX)) throw new Error();
    let b64 = trimmed.slice(PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    const obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!isShape(obj)) throw new Error();
    return normalize(obj);
  } catch {
    throw new Error('Code invalide');
  }
}

export function loadProgress(storage = globalThis.localStorage) {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return defaultProgress();
    const obj = JSON.parse(raw);
    return isShape(obj) ? normalize(obj) : defaultProgress();
  } catch {
    return defaultProgress();
  }
}

export function saveProgress(p, storage = globalThis.localStorage) {
  try {
    storage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* stockage indisponible : on ignore */
  }
}
