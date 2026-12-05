/**
 * Localisation par capture, au niveau de l'application (survit aux changements d'onglet).
 *
 * - Un seul `FolderWatcher` pour tout le site : le bouton « Me localiser » de la carte et
 *   le bouton « Dossier de captures » des réglages appellent `startWatch()`.
 * - `submitShot` / `submitName` : capture reçue (dossier, dépôt de fichier, nom collé) →
 *   carte trouvée par `findMap` (carte ouverte d'abord : `setOpenMap`, publiée par l'onglet
 *   Carte et par tout choix de carte) → `hooks.show(map, position)`.
 *   Nom illisible → « Nom de capture non reconnu » (RF1) ; hors de toutes les cartes →
 *   « Position hors carte » (RF2), sans marqueur.
 * Importable sous Node : rien n'est touché dans le navigateur avant `initLocator`.
 */
import { parseScreenshotName, isWatchSupported, FolderWatcher } from './screenshot.js';
import { findMap } from './geo.js';

export const MSG_UNRECOGNIZED = 'Nom de capture non reconnu';
export const MSG_OFF_MAP = 'Position hors carte';

let mapsJsonPromise = null;
/** Calage des cartes (data/maps.json), chargé une seule fois. */
export function loadMapsJson(fetchFn = globalThis.fetch) {
  if (!mapsJsonPromise) {
    mapsJsonPromise = fetchFn('data/maps.json')
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .catch(e => {
        mapsJsonPromise = null; // réessayer au prochain appel
        throw e;
      });
  }
  return mapsJsonPromise;
}

/**
 * Carte d'une capture (fonction pure).
 * @param {object|null} parsed résultat de parseScreenshotName
 * @param {string|undefined} current carte ouverte, essayée en premier
 * @param {string[]} mapNames cartes des données
 * @returns {{map: string}|{error: string}}
 */
export function resolveShot(parsed, current, mapNames, mapsJson) {
  if (!parsed) return { error: MSG_UNRECOGNIZED };
  const candidates = [...new Set([current, ...mapNames].filter(Boolean))];
  const map = findMap(parsed, candidates, mapsJson);
  return map ? { map } : { error: MSG_OFF_MAP };
}

const pad = n => String(n).padStart(2, '0');
/** « HH:MM » de la capture (nom de fichier), sinon heure de réception. */
export function shotTime(parsed, now = new Date()) {
  if (parsed?.date) return parsed.date.slice(11, 16);
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Nom de fichier seul (un chemin Windows ou Unix collé est accepté). */
export const baseName = s => String(s ?? '').trim().replace(/^"|"$/g, '').split(/[\\/]/).pop();

// ---- état partagé -------------------------------------------------------------

let hooks = null;
let watcher = null;
let openMap = null; // dernière carte affichée ou choisie : essayée en premier (I5)

/** Carte ouverte (onglet Carte, ou carte choisie ailleurs) : prioritaire pour placer une capture. */
export function setOpenMap(name) {
  if (name) openMap = name;
}
export const getOpenMap = () => openMap;
let status = 'unsupported'; // 'unsupported' | 'inactive' | 'pending' | 'active'
const listeners = new Set();

const STATUS_TEXT = {
  unsupported: 'Surveillance du dossier impossible sur ce navigateur (Chrome ou Edge sur PC) : dépose une capture ou colle son nom.',
  inactive: 'Accès au dossier requis',
  pending: 'Accès au dossier…',
  active: 'Surveillance du dossier active',
};
export const statusText = s => STATUS_TEXT[s] ?? '';
export const getStatus = () => status;

function setStatus(s) {
  status = s;
  for (const fn of listeners) fn(s);
}

/** Abonnement à l'état de surveillance ; renvoie la fonction de désabonnement. */
export function onStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * @param {{ toast(msg), currentMap(): string|undefined, mapNames(): string[], show(map, position) }} h
 */
export function initLocator(h) {
  hooks = h;
  if (!isWatchSupported()) return;
  watcher = new FolderWatcher((parsed, name) => { submitShot(parsed, name); });
  setStatus('inactive');
  // Reprise silencieuse : réussit seulement si le navigateur a gardé l'autorisation.
  watcher.resume().then(ok => { if (ok) setStatus('active'); }).catch(() => {});
}

/** À appeler depuis un clic : reprend le dossier mémorisé, sinon ouvre le sélecteur. */
export async function startWatch() {
  if (!watcher) return status;
  if (status === 'pending') return status;
  setStatus('pending');
  try {
    const ok = await watcher.resume().catch(() => false);
    if (!ok) await watcher.pick();
    setStatus('active');
  } catch {
    setStatus('inactive');
  }
  return status;
}

/** Capture reçue. Renvoie la position placée, ou null (message affiché). */
export async function submitShot(parsed, name) {
  if (!hooks) return null;
  if (!parsed) {
    hooks.toast(MSG_UNRECOGNIZED);
    return null;
  }
  let mapsJson;
  try {
    mapsJson = await loadMapsJson();
  } catch {
    hooks.toast('Calage des cartes indisponible');
    return null;
  }
  const r = resolveShot(parsed, openMap ?? hooks.currentMap(), hooks.mapNames(), mapsJson);
  if (r.error) {
    hooks.toast(r.error);
    return null;
  }
  const position = { ...parsed, map: r.map, name, time: shotTime(parsed) };
  hooks.show(r.map, position);
  return position;
}

/** Nom de fichier collé ou déposé. */
export function submitName(raw) {
  const name = baseName(raw);
  return submitShot(parseScreenshotName(name), name);
}
