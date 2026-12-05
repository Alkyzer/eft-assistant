/**
 * Coquille de l'application : chargement des données, routage par hash,
 * progression, et contexte passé aux vues.
 *
 * Chaque vue exporte `render(root, ctx)` avec :
 *   ctx = {
 *     data,          // { tasks, maps, fetchedAt, stale, partial?, demo? } — corrections communautaires appliquées
 *     tasksById,     // Map id → quête
 *     progress,      // { completed, story, settings: { level, faction, gameMode, loyalty } }
 *     params,        // état non stocké dans le hash, ex. { map: 'customs' }
 *     demo,          // true si ?demo
 *     setProgress(p),// enregistre, recharge les données si gameMode change, re-rend la vue
 *     go(hash, params?), // change d'onglet (#raid, #carte, #quetes, #histoire, #fir, #reglages)
 *     mapName(normalizedName), // nom affiché de la carte
 *     dataLabel,     // « Données du JJ/MM HH:MM » (+ « (hors ligne) » / « (incomplètes) »)
 *     toast(msg),    // message bref (aria-live)
 *     story,         // { chapters, fr } : chapitres d'histoire (overlay) et leur traduction (data/story-fr.json)
 *   }
 * `params.position` : dernière capture placée ({ map, x, y, z, yaw, time, name }), posée par
 * js/locator.js via `go('#carte', { map, position })`.
 * Cycle de vie (voir js/lifecycle.js) : `render(root, ctx)` peut renvoyer rien,
 * une fonction `cleanup`, ou `{ cleanup?(), update?(ctx) }`.
 *   - changement d'onglet : `cleanup()` de l'ancienne vue, `root` vidé, nouveau `render` ;
 *   - nouveau rendu du même onglet (setProgress, go(même hash, params)) : `update(ctx)`
 *     si la vue le fournit, sinon `cleanup()` puis reconstruction complète.
 */
import { loadProgress, saveProgress } from './progress.js';
import { loadData, sanitizeData } from './api.js';
import { applyOverlay, isNewerOverlay, loadRemoteOverlay, loadVendoredOverlay } from './overlay.js';
import { dataLabel } from './dom.js';
import { createViewHost } from './lifecycle.js';
import { initLocator, setOpenMap, submitName } from './locator.js';
import * as raid from './views/raid.js';
import * as map from './views/map.js';
import * as quests from './views/quests.js';
import * as story from './views/story.js';
import { activeChapters, loadStoryFr } from './story.js';
import * as fir from './views/fir.js';
import * as settings from './views/settings.js';

const VIEWS = { '#raid': raid, '#carte': map, '#quetes': quests, '#histoire': story, '#fir': fir, '#reglages': settings };
const TITLES = { '#raid': 'Prochain raid', '#carte': 'Carte', '#quetes': 'Quêtes', '#histoire': 'Histoire', '#fir': 'À garder (FIR)', '#reglages': 'Réglages' };
const DEFAULT_TAB = '#raid';
const DEMO = new URLSearchParams(location.search).has('demo');

// En démo, la progression est rangée à part pour ne pas écraser la vraie.
const demoStorage = {
  getItem: k => { try { return localStorage.getItem(`demo:${k}`); } catch { return null; } },
  setItem: (k, v) => { try { localStorage.setItem(`demo:${k}`, v); } catch { /* ignoré */ } },
};
const storage = DEMO ? demoStorage : globalThis.localStorage;

const $ = id => document.getElementById(id);
const state = {
  raw: null,       // données telles que chargées (avant corrections communautaires)
  overlay: null,   // corrections communautaires en vigueur (copie embarquée, puis en ligne si plus récente)
  vendoredOverlay: null, // copie embarquée des corrections (repli pour les chapitres d'histoire)
  storyFr: null,   // traduction des chapitres d'histoire (null : textes anglais marqués VO)
  data: null,
  tasksById: new Map(),
  mapNames: new Map(),
  progress: loadProgress(storage),
  params: {},
};
const host = createViewHost($('view'));

async function fetchRaw(gameMode) {
  if (!DEMO) return loadData({ gameMode });
  const res = await fetch('data/demo.json');
  if (!res.ok) throw new Error('API injoignable');
  const { tasks, maps } = sanitizeData(await res.json());
  return { tasks, maps, fetchedAt: Date.now(), stale: false, demo: true };
}

// Copie embarquée des corrections : chargée une fois, en parallèle des données ; un échec
// ne bloque jamais l'appli (données sans corrections).
let vendored;
const vendoredOverlay = () => (vendored ||= loadVendoredOverlay().catch(err => {
  console.warn('Corrections communautaires indisponibles :', err?.message || err);
  return null;
}));

// Traduction des chapitres d'histoire : chargée une fois ; un échec laisse l'anglais.
let storyFr;
const storyTranslation = () => (storyFr ||= loadStoryFr());

/** Données brutes (API, JSON, cache ou démo) + corrections : le cache garde les données brutes. */
async function fetchData(gameMode) {
  const [raw, overlay, fr] = await Promise.all([fetchRaw(gameMode), vendoredOverlay(), storyTranslation()]);
  state.storyFr = fr;
  state.vendoredOverlay = overlay; // repli des chapitres d'histoire si l'overlay en ligne n'en a pas
  if (isNewerOverlay(overlay, state.overlay)) state.overlay = overlay;
  return raw;
}

function setRaw(raw) {
  state.raw = raw;
  setData(applyOverlay(raw, state.overlay, { gameMode: state.progress.settings.gameMode }));
}

/** Version en ligne des corrections, après le premier affichage ; ré-appliquée si plus récente. */
function refreshOverlay() {
  if (DEMO) return; // la démo reste hors ligne
  loadRemoteOverlay().then(o => {
    if (!isNewerOverlay(o, state.overlay)) return;
    state.overlay = o;
    if (state.raw) { setRaw(state.raw); render(); }
  }).catch(() => { /* hors ligne : la copie embarquée suffit */ });
}

function setData(data) {
  const tasksById = new Map(data.tasks.map(t => [t.id, t]));
  const mapNames = new Map((data.maps || []).map(m => [m.normalizedName, m.name]));
  state.data = data;
  state.tasksById = tasksById;
  state.mapNames = mapNames;
}

function show(screen) {
  $('loading').hidden = screen !== 'loading';
  $('error').hidden = screen !== 'error';
  $('app').hidden = screen !== 'app';
}

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}

const currentTab = () => (VIEWS[location.hash] ? location.hash : DEFAULT_TAB);

function ctx() {
  return {
    data: state.data,
    tasksById: state.tasksById,
    progress: state.progress,
    params: state.params,
    demo: DEMO,
    setProgress,
    go,
    mapName: n => state.mapNames.get(n) ?? n ?? '',
    dataLabel: dataLabel(state.data),
    toast,
    story: { chapters: activeChapters(state.overlay, state.vendoredOverlay), fr: state.storyFr },
  };
}

function render() {
  const tab = currentTab();
  const root = $('view');
  for (const a of document.querySelectorAll('[data-tab]')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  $('data-status').textContent = dataLabel(state.data);
  $('data-status').classList.toggle('warn', Boolean(state.data?.stale || state.data?.partial));
  document.title = `${TITLES[tab]} — Assistant EFT`;

  // Conserver le focus sur un élément équivalent après re-rendu.
  const active = document.activeElement;
  const focusKey = root.contains(active) ? active?.dataset?.focusKey : null;
  const sameTab = host.key === tab;
  const how = host.show(tab, VIEWS[tab], ctx());
  if (how === 'mount' && focusKey) root.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus();
  if (!sameTab) window.scrollTo(0, 0);
}

function go(hash, params) {
  if (params) state.params = { ...state.params, ...params };
  if (params?.map) setOpenMap(params.map);
  const target = VIEWS[hash] ? hash : DEFAULT_TAB;
  if (location.hash === target) render();
  else location.hash = target;
}

async function setProgress(p) {
  const prevMode = state.progress.settings.gameMode;
  state.progress = p;
  saveProgress(p, storage);
  if (p.settings.gameMode !== prevMode) {
    show('loading');
    try {
      setRaw(await fetchData(p.settings.gameMode));
    } catch {
      // Pas de données pour ce mode : on reste sur l'ancien plutôt que de bloquer l'appli.
      state.progress = { ...p, settings: { ...p.settings, gameMode: prevMode } };
      saveProgress(state.progress, storage);
      toast(`Données ${p.settings.gameMode === 'pve' ? 'PvE' : 'PvP'} injoignables — mode inchangé`);
    }
    show('app');
  }
  render();
}

async function boot() {
  show('loading');
  try {
    setRaw(await fetchData(state.progress.settings.gameMode));
  } catch {
    show('error');
    $('retry').focus();
    return;
  }
  show('app');
  render();
  refreshOverlay();
}

window.addEventListener('hashchange', () => {
  // Ignorer les ancres qui ne sont pas des onglets (ex. lien d'évitement).
  if (state.data && (location.hash === '' || VIEWS[location.hash])) render();
});
document.querySelector('.skip').addEventListener('click', e => {
  e.preventDefault();
  $('view').focus();
});
$('retry').addEventListener('click', boot);
initLocator({
  toast,
  currentMap: () => state.params.map,
  mapNames: () => (state.data?.maps || []).map(m => m.normalizedName),
  // Une capture reçue ouvre la carte, quel que soit l'onglet affiché.
  show: (map, position) => { if (state.data) go('#carte', { map, position }); },
});
// Capture déposée n'importe où sur la page : jamais de navigation vers l'image (la
// surveillance du dossier serait perdue) ; le nom est placé comme depuis la zone de dépôt.
const isTextField = t => t instanceof Element && t.closest('input, textarea, [contenteditable]');
window.addEventListener('dragover', e => {
  if (e.dataTransfer?.types?.includes('Files') || !isTextField(e.target)) e.preventDefault();
});
window.addEventListener('drop', e => {
  const hasFile = Boolean(e.dataTransfer?.files?.length);
  if (e.defaultPrevented) return; // déjà traité (zone de dépôt de l'onglet Carte)
  if (!hasFile && isTextField(e.target)) return; // texte déposé dans un champ : comportement normal
  e.preventDefault();
  const name = hasFile ? e.dataTransfer.files[0].name : e.dataTransfer?.getData('text/plain');
  if (name && state.data) submitName(name);
});
boot();
