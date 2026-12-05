/**
 * Onglet « Carte » : fond SVG tarkov.dev dans Leaflet (CRS de js/geo.js), sorties,
 * objectifs des quêtes en cours, spawns, étages et marqueur « Moi » issu d'une capture.
 *
 * Cycle de vie : `render` renvoie `{ update, cleanup }`.
 *   - update(ctx) : même carte → calques de marqueurs reconstruits sur place (zoom gardé) ;
 *     autre carte → nouvelle instance Leaflet (le CRS change d'une carte à l'autre).
 *   - cleanup() : `map.remove()`, observateurs et abonnements arrêtés. La surveillance du
 *     dossier (js/locator.js) n'est PAS arrêtée : elle vit au niveau de l'application.
 * Chaînes de données : uniquement `textContent` / éléments DOM (jamais de HTML construit).
 */
import { h } from '../dom.js';
import { mapConfig, boundsFor, crsFor, floorFor, toLatLng, findMap } from '../geo.js';
import { questState } from '../quests.js';
import { isWatchSupported } from '../screenshot.js';
import { loadMapsJson, startWatch, submitName, getStatus, onStatus, statusText, setOpenMap } from '../locator.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_FALLBACK = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/main/';

// ---- fonctions pures (testées sous Node) ---------------------------------------

const FACTION_LABEL = { pmc: 'PMC', scav: 'Scav', shared: 'Partagée' };
export const factionLabel = f => FACTION_LABEL[f] ?? String(f ?? '');

// Devises (ids tarkov.dev) : montant affiché avec son symbole.
const CURRENCY = { '5449016a4bdc2d6f028b456f': '₽', '5696686a4bdc2da3298b456a': '$', '569668774bdc2da2298b4568': '€' };
const fmtCount = n => Number(n).toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0');

/** « 50 000 ₽ » pour une devise, sinon « 2 × Bouteille de vodka ». */
export function paymentLabel(t) {
  if (!t?.item) return '';
  const sym = CURRENCY[t.item.id];
  return sym ? `${fmtCount(t.count)} ${sym}` : `${fmtCount(t.count)} × ${t.item.name}`;
}

/** Conditions d'une sortie : leviers (`switches`) et paiement (`transferItem`). */
export const extractConditions = e => [
  ...(e.switches || []).filter(s => s?.name).map(s => `Levier : ${s.name}`),
  ...(e.transferItem?.item ? [`Paiement : ${paymentLabel(e.transferItem)}`] : []),
];

export const sortedExtracts = extracts =>
  [...(extracts || [])].sort((a, b) => String(a.name).localeCompare(String(b.name), 'fr'));

/** Nom d'étage en français (« 2nd Floor » → « 2e étage »). */
export function floorLabel(name) {
  if (!name) return 'Rez-de-chaussée';
  const m = /^(\d+)(?:st|nd|rd|th) Floor$/i.exec(name);
  if (m) return m[1] === '1' ? '1er étage' : `${m[1]}e étage`;
  return { Underground: 'Sous-sol', Basement: 'Sous-sol', Tunnels: 'Tunnels', Garage: 'Garage', Bunkers: 'Bunkers' }[name] ?? name;
}

/** Port exact de getScaledBounds (tarkov-dev) : bornes [[x,z],[x,z]] → [[lat,lng],[lat,lng]] agrandies. */
export function scaledBounds(bounds, f) {
  const cx = (bounds[0][0] + bounds[1][0]) / 2;
  const cy = (bounds[0][1] + bounds[1][1]) / 2;
  const w = (bounds[1][0] - bounds[0][0]) * f;
  const hgt = (bounds[1][1] - bounds[0][1]) * f;
  return [[cy - hgt / 2, cx - w / 2], [cy + hgt / 2, cx + w / 2]];
}

/** Cartes des données qui ont un calage interactif, triées par nom. */
export function interactiveMaps(dataMaps, mapsJson) {
  const seen = new Set();
  return (dataMaps || [])
    .filter(m => !seen.has(m.normalizedName) && seen.add(m.normalizedName) && mapConfig(m.normalizedName, mapsJson))
    .map(m => ({ id: m.normalizedName, name: m.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/** Zones des objectifs des quêtes disponibles (ou à choix exclusif) sur `mapName`. */
export function questZones(tasks, mapName, progress, tasksById) {
  const out = [];
  for (const task of tasks || []) {
    const { state } = questState(task, progress, tasksById);
    if (state !== 'available' && state !== 'exclusive') continue;
    for (const o of task.objectives || []) {
      for (const z of o.zones || []) {
        if (z.map?.normalizedName === mapName && z.position) out.push({ task, objective: o, position: z.position });
      }
    }
  }
  return out;
}

/** Angle à l'écran (degrés, 0 = haut, sens horaire) du vecteur p1 → p2 en pixels. */
export const screenAngle = (p1, p2) => (Math.atan2(p2.x - p1.x, -(p2.y - p1.y)) * 180) / Math.PI;

/** Sélecteurs d'une feuille de style SVG limités à `.eft-map-svg` (évite les fuites vers la page). */
export function scopeCss(css, scope = '.eft-map-svg') {
  const clean = String(css).replace(/\/\*[\s\S]*?\*\//g, '');
  if (clean.includes('@')) return '';
  return clean.replace(/(\s*)([^{}]+)\{/g, (_, ws, sel) =>
    `${ws}${sel.split(',').map(s => s.trim()).filter(Boolean).map(s => `${scope} ${s}`).join(', ')} {`);
}

// ---- SVG ------------------------------------------------------------------------

const svgCache = new Map(); // svgPath → Promise<string>

async function fetchText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

function svgText(svgPath) {
  if (!svgCache.has(svgPath)) {
    const p = fetchText(svgPath).catch(() => fetchText(SVG_FALLBACK + svgPath.split('/').pop()));
    p.catch(() => svgCache.delete(svgPath));
    svgCache.set(svgPath, p);
  }
  return svgCache.get(svgPath);
}

function sanitize(root) {
  for (const el of root.querySelectorAll('script, foreignObject, iframe, object, embed')) el.remove();
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name) || (/href$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) el.removeAttribute(a.name);
    }
  }
}

/** Remplit `outer` avec le SVG de la carte ; groupes marqués comme tarkov-dev (base / calques). */
function fillSvg(outer, text, cfg) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const inner = doc.documentElement;
  if (!inner || inner.nodeName !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error('SVG illisible');
  sanitize(inner);
  for (const st of inner.querySelectorAll('style')) st.textContent = scopeCss(st.textContent);
  const node = document.importNode(inner, true);
  node.removeAttribute('width');
  node.removeAttribute('height');
  outer.setAttribute('viewBox', inner.getAttribute('viewBox') || '');
  outer.replaceChildren(node);
  for (const g of node.children) {
    if (g.nodeName !== 'g' || !g.id) continue;
    if (g.id === cfg.svgLayer || g.dataset.keepWithGroup === cfg.svgLayer) g.classList.add('base-layer');
    else g.classList.add('hidden-layer', 'overlay-layer');
  }
}

/** Étage affiché : calque non « show » → fond estompé, seul son groupe visible (tarkov-dev). */
function applyFloor(outer, cfg, floor) {
  if (!outer) return;
  const layer = (cfg.layers || []).find(l => l.name === floor && l.svgLayer);
  outer.classList.toggle('off-level', Boolean(layer && !layer.show));
  const node = outer.firstElementChild;
  if (!node) return;
  for (const g of node.children) {
    if (g.classList.contains('overlay-layer')) g.classList.toggle('hidden-layer', !layer || g.id !== layer.svgLayer);
  }
}

const floorsOf = cfg => (cfg?.svgPath ? (cfg.layers || []).filter(l => l.svgLayer) : []);
const defaultFloor = cfg => floorsOf(cfg).find(l => l.show)?.name ?? null;

// ---- marqueurs --------------------------------------------------------------------

function dotIcon(L, cls, size = 30) {
  return L.divIcon({
    className: `mk ${cls}`, iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2],
    html: h('span', { class: 'mk-dot' }),
  });
}

function arrowEl(angle) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.transform = `rotate(${angle}deg)`;
  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', '20'); ring.setAttribute('cy', '20'); ring.setAttribute('r', '9');
  ring.setAttribute('class', 'me-ring');
  const arrow = document.createElementNS(SVG_NS, 'path');
  arrow.setAttribute('d', 'M20 2 L29 24 L20 19 L11 24 Z');
  arrow.setAttribute('class', 'me-arrow');
  svg.append(ring, arrow);
  return h('span', { class: 'me-wrap' }, svg);
}

const popup = (...lines) => h('div', { class: 'pop' }, lines);

// ---- vue -----------------------------------------------------------------------------

// Calques cochés : gardés d'une visite à l'autre de l'onglet.
const toggles = { pmc: true, scav: true, shared: true, quests: true, spawns: false };
const LAYERS = [
  ['pmc', 'Sorties PMC'], ['scav', 'Sorties Scav'], ['shared', 'Sorties partagées'],
  ['quests', 'Objectifs de mes quêtes'], ['spawns', 'Spawns'],
];
let handledPosition = null; // dernière position déjà centrée (évite de recentrer à chaque visite)

export function render(root, ctxIn) {
  let ctx = ctxIn;
  let disposed = false;
  let mapsJson = null;
  let L = null;
  let lmap = null, cfg = null, curName = null, floor = null, svgEl = null;
  let groups = {};
  let meMarker = null;
  const extractMarkers = new Map();
  const offs = [];

  // -- DOM
  const mapSelect = h('select', {
    id: 'map-select', 'data-focus-key': 'map-select',
    onchange: e => pickMap(e.target.value),
  });
  const floorSelect = h('select', {
    id: 'floor-select', 'data-focus-key': 'floor-select',
    onchange: e => setFloor(e.target.value || null),
  });
  const floorField = h('div', { class: 'field', hidden: true },
    h('label', { for: 'floor-select' }, 'Étage'), floorSelect);
  const watchStatus = h('p', { class: 'small muted locate-status', role: 'status' });
  const locateBtn = h('button', { class: 'btn primary', type: 'button', id: 'locate-btn', onclick: locate }, 'Me localiser');
  const mapWrap = h('div', { class: 'map-wrap' });
  const posInfo = h('p', { class: 'pos-info', role: 'status' });
  const extractList = h('ul', { class: 'extract-list' });
  const extractCount = h('span', { class: 'count' });

  const checks = LAYERS.map(([key, label]) => h('label', { class: `layer-toggle lt-${key}` },
    h('input', {
      type: 'checkbox', 'data-focus-key': `layer-${key}`, checked: toggles[key],
      onchange: e => { toggles[key] = e.target.checked; syncLayers(); },
    }),
    h('span', { class: 'swatch', 'aria-hidden': 'true' }), label));

  const nameInput = h('input', {
    id: 'shot-name', type: 'text', autocomplete: 'off', spellcheck: 'false',
    placeholder: '2026-12-05[10-12]_123.45, 2.10, -67.89_…',
  });
  const fileInput = h('input', {
    type: 'file', accept: 'image/*', class: 'sr-only', id: 'shot-file',
    onchange: e => { const f = e.target.files?.[0]; if (f) submitName(f.name); e.target.value = ''; },
  });
  const dropZone = h('label', {
    class: 'drop-zone', for: 'shot-file',
    ondragover: e => { e.preventDefault(); dropZone.classList.add('over'); },
    ondragleave: () => dropZone.classList.remove('over'),
    ondrop: e => {
      e.preventDefault();
      dropZone.classList.remove('over');
      const f = e.dataTransfer?.files?.[0];
      const name = f ? f.name : e.dataTransfer?.getData('text/plain');
      if (name) submitName(name);
    },
  }, h('strong', {}, 'Dépose une capture ici'), h('span', { class: 'small muted' }, 'ou touche pour la choisir — seul son nom est lu'));
  const fallback = h('details', { class: 'panel locate-fallback' },
    h('summary', {}, 'Placer une capture à la main'),
    fileInput, dropZone,
    h('form', {
      class: 'paste-form',
      onsubmit: e => { e.preventDefault(); if (nameInput.value.trim()) submitName(nameInput.value); },
    },
    h('div', { class: 'field' }, h('label', { for: 'shot-name' }, 'Ou colle le nom du fichier'), nameInput),
    h('button', { class: 'btn', type: 'submit' }, 'Placer')));
  if (!isWatchSupported()) fallback.open = true;

  const placeholder = h('div', { class: 'map-empty muted' }, 'Chargement de la carte…');
  mapWrap.append(placeholder);

  root.append(
    h('h1', { class: 'view-title' }, 'Carte'),
    h('div', { class: 'map-toolbar' },
      h('div', { class: 'field' }, h('label', { for: 'map-select' }, 'Carte'), mapSelect),
      floorField,
      h('div', { class: 'locate' }, locateBtn, watchStatus)),
    h('div', { class: 'map-layout' },
      h('div', { class: 'map-main' }, mapWrap, posInfo),
      h('aside', { class: 'map-side' },
        h('fieldset', { class: 'panel layers' }, h('legend', {}, 'Calques'), checks),
        h('section', { class: 'panel', 'aria-labelledby': 'extracts-title' },
          h('h2', { id: 'extracts-title' }, 'Sorties ', extractCount), extractList))),
    fallback);

  const showStatus = s => { watchStatus.textContent = statusText(s); locateBtn.disabled = s === 'pending'; };
  showStatus(getStatus());
  offs.push(onStatus(showStatus));

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => lmap?.invalidateSize()) : null;
  ro?.observe(mapWrap);

  async function locate() {
    if (!isWatchSupported()) {
      fallback.open = true;
      nameInput.focus();
      return;
    }
    await startWatch();
  }

  // -- carte
  function targetMap() {
    const opts = interactiveMaps(ctx.data.maps, mapsJson);
    // Carte demandée sans calage interactif : message « Pas de carte interactive » (mountMap),
    // jamais Customs à sa place.
    const wanted = ctx.params.map || curName;
    if (wanted) return wanted;
    return opts.find(o => o.id === 'customs')?.id ?? opts[0]?.id ?? null;
  }

  /**
   * Choix d'une carte dans le sélecteur. Si la dernière capture a été placée sur une autre
   * carte et que ses coordonnées tiennent dans celle-ci, le marqueur la suit (correction
   * d'une carte mal devinée) ; sinon il reste sur sa carte.
   */
  function pickMap(name) {
    const p = ctx.params.position;
    const moved = p && p.map !== name && mapsJson && findMap(p, [name], mapsJson) === name;
    ctx.go('#carte', moved ? { map: name, position: { ...p, map: name } } : { map: name });
  }

  function fillMapSelect(current) {
    const opts = interactiveMaps(ctx.data.maps, mapsJson);
    if (current && !opts.some(o => o.id === current)) opts.unshift({ id: current, name: ctx.mapName(current) });
    mapSelect.replaceChildren(...opts.map(o => h('option', { value: o.id }, o.name)));
    mapSelect.value = current ?? '';
  }

  function fillFloorSelect() {
    const floors = floorsOf(cfg);
    floorField.hidden = floors.length === 0;
    floorSelect.replaceChildren(
      h('option', { value: '' }, floorLabel(null)),
      ...floors.map(l => h('option', { value: l.name }, floorLabel(l.name))));
    floorSelect.value = floor ?? '';
  }

  function setFloor(name) {
    floor = floorsOf(cfg).some(l => l.name === name) ? name : null;
    floorSelect.value = floor ?? '';
    applyFloor(svgEl, cfg, floor);
  }

  function teardownMap() {
    lmap?.remove();
    lmap = null; svgEl = null; meMarker = null; groups = {};
    extractMarkers.clear();
  }

  function mountMap(name) {
    teardownMap();
    curName = name;
    setOpenMap(name);
    cfg = name ? mapConfig(name, mapsJson) : null;
    floor = defaultFloor(cfg);
    fillMapSelect(name);
    fillFloorSelect();
    const el = h('div', { class: 'leaflet-host' });
    mapWrap.replaceChildren(el);
    if (!cfg) {
      mapWrap.replaceChildren(h('div', { class: 'map-empty muted' },
        name ? `Pas de carte interactive pour ${ctx.mapName(name)}.` : 'Aucune carte disponible.'));
      posInfo.textContent = '';
      renderExtractList((ctx.data.maps || []).find(m => m.normalizedName === name));
      return;
    }
    const bounds = boundsFor(cfg);
    lmap = L.map(el, {
      crs: crsFor(cfg, L),
      zoomSnap: 0.1,
      wheelPxPerZoomLevel: 120,
      attributionControl: false,
      minZoom: 0,
      maxZoom: Math.max(7, cfg.maxZoom),
      maxBounds: scaledBounds(cfg.bounds, 1.5),
    });
    // minZoom de tarkov-dev, abaissé si l'écran est trop petit pour voir toute la carte
    // (getBoundsZoom est borné par minZoom : calculé avec minZoom = 0).
    const fit = lmap.getBoundsZoom(bounds);
    lmap.setMinZoom(Number.isFinite(fit) ? Math.min(cfg.minZoom, Math.floor(fit * 10) / 10) : cfg.minZoom);
    lmap.fitBounds(bounds);

    if (cfg.svgPath) {
      svgEl = document.createElementNS(SVG_NS, 'svg');
      svgEl.setAttribute('xmlns', SVG_NS);
      const svgBounds = cfg.svgBounds ? boundsFor({ bounds: cfg.svgBounds }) : bounds;
      L.svgOverlay(svgEl, svgBounds, { className: 'eft-map-svg', interactive: false }).addTo(lmap);
      const mine = svgEl;
      svgText(cfg.svgPath)
        .then(text => {
          if (svgEl !== mine) return;
          fillSvg(mine, text, cfg);
          applyFloor(mine, cfg, floor);
        })
        .catch(() => { if (svgEl === mine) ctx.toast('Fond de carte indisponible'); });
    } else if (cfg.tilePath) {
      L.tileLayer(cfg.tilePath, {
        tileSize: cfg.tileSize || 256, bounds, maxNativeZoom: cfg.maxZoom, maxZoom: Math.max(7, cfg.maxZoom),
      }).addTo(lmap);
    }
    buildMarkers();
  }

  function buildMarkers() {
    for (const g of Object.values(groups)) g.remove();
    groups = Object.fromEntries(LAYERS.map(([k]) => [k, L.layerGroup()]));
    groups.me = L.layerGroup().addTo(lmap);
    extractMarkers.clear();
    meMarker = null;
    const mapData = (ctx.data.maps || []).find(m => m.normalizedName === curName);

    for (const e of mapData?.extracts || []) {
      if (!e.position || !groups[e.faction]) continue;
      const m = L.marker(toLatLng(e.position), {
        icon: dotIcon(L, `mk-${e.faction}`), title: e.name, alt: e.name, riseOnHover: true,
      }).bindPopup(popup(
        h('strong', {}, e.name),
        h('span', { class: `fac fac-${e.faction}` }, factionLabel(e.faction)),
        extractConditions(e).map(c => h('span', {}, c))));
      m.addTo(groups[e.faction]);
      extractMarkers.set(e.id ?? e.name, m);
    }

    for (const z of questZones(ctx.data.tasks, curName, ctx.progress, ctx.tasksById)) {
      L.marker(toLatLng(z.position), { icon: dotIcon(L, 'mk-quest', 26), title: z.task.name, alt: z.task.name })
        .bindTooltip(h('span', {}, z.task.name), { permanent: true, direction: 'right', offset: [10, 0], className: 'quest-label' })
        .bindPopup(popup(h('strong', {}, z.task.name), h('span', {}, z.objective.description || '')))
        .addTo(groups.quests);
    }

    for (const s of mapData?.spawns || []) {
      if (!s.position || (s.categories && !s.categories.includes('player'))) continue;
      const sides = (s.sides || []).map(x => (x === 'pmc' ? 'PMC' : x === 'scav' ? 'Scav' : 'tous')).join(', ');
      L.circleMarker(toLatLng(s.position), { radius: 5, className: 'spawn', weight: 1 })
        .bindPopup(popup(h('strong', {}, 'Spawn'), sides ? h('span', {}, sides) : null))
        .addTo(groups.spawns);
    }

    syncLayers();
    renderExtractList(mapData);
    drawMe();
  }

  function syncLayers() {
    if (!lmap) return;
    for (const [k] of LAYERS) {
      if (toggles[k]) groups[k]?.addTo(lmap);
      else groups[k]?.remove();
    }
  }

  function renderExtractList(mapData) {
    const list = sortedExtracts(mapData?.extracts);
    extractCount.textContent = list.length ? `(${list.length})` : '';
    if (!list.length) {
      extractList.replaceChildren(h('li', { class: 'muted small' }, 'Aucune sortie connue pour cette carte.'));
      return;
    }
    extractList.replaceChildren(...list.map(e => h('li', {},
      h('button', {
        type: 'button', class: `extract-item fac-${e.faction}`,
        onclick: () => focusExtract(e),
      },
      h('span', { class: 'ex-name' }, e.name),
      h('span', { class: `fac fac-${e.faction}` }, factionLabel(e.faction)),
      extractConditions(e).map(c => h('span', { class: 'ex-cond small' }, c))))));
  }

  function focusExtract(e) {
    if (!lmap || !e.position) return;
    const ll = toLatLng(e.position);
    lmap.setView(ll, Math.max(lmap.getZoom(), lmap.getMinZoom() + 1));
    const m = extractMarkers.get(e.id ?? e.name);
    if (m && lmap.hasLayer(m)) m.openPopup();
    else L.popup().setLatLng(ll).setContent(popup(h('strong', {}, e.name), h('span', {}, factionLabel(e.faction)))).openOn(lmap);
    mapWrap.scrollIntoView({ block: 'nearest' });
  }

  // -- position « Moi »
  function drawMe() {
    groups.me?.clearLayers();
    meMarker = null;
    const p = ctx.params.position;
    if (!lmap || !p || p.map !== curName) {
      posInfo.textContent = lmap && p ? `Dernière position (${p.time}) sur ${ctx.mapName(p.map)}.` : '';
      return;
    }
    const ll = toLatLng(p);
    const yaw = (p.yaw * Math.PI) / 180;
    const ahead = toLatLng({ x: p.x + Math.sin(yaw) * 10, z: p.z + Math.cos(yaw) * 10 });
    const angle = screenAngle(lmap.project(ll, 0), lmap.project(ahead, 0));
    meMarker = L.marker(ll, {
      icon: L.divIcon({ className: 'me-icon', iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -20], html: arrowEl(angle) }),
      zIndexOffset: 1000, title: 'Moi', alt: 'Moi', keyboard: true,
    }).bindPopup(popup(h('strong', {}, 'Moi'), h('span', {}, `Capture de ${p.time}`))).addTo(groups.me);
    const fl = floorFor(p.y, cfg, p);
    posInfo.textContent = `Position du ${p.time}${fl ? ` — ${floorLabel(fl)}` : ''}. `
      + `Carte : ${ctx.mapName(curName)} — pas la bonne ? Choisis-la ci-dessus.`;
  }

  function applyPosition() {
    const p = ctx.params.position;
    if (!lmap || !p || p.map !== curName) return;
    if (p === handledPosition) return;
    handledPosition = p;
    setFloor(floorFor(p.y, cfg, p));
    lmap.setView(toLatLng(p), Math.max(lmap.getZoom(), lmap.getMinZoom() + 1));
    mapWrap.scrollIntoView({ block: 'nearest' });
  }

  // -- cycle de vie
  async function init() {
    L = globalThis.L;
    if (!L) {
      placeholder.textContent = 'Carte indisponible : la bibliothèque Leaflet n’a pas pu être chargée.';
      return;
    }
    try {
      mapsJson = await loadMapsJson();
    } catch {
      if (!disposed) placeholder.textContent = 'Carte indisponible : calage des cartes introuvable.';
      return;
    }
    if (disposed) return;
    mountMap(targetMap());
    applyPosition();
  }
  init();

  return {
    update(next) {
      ctx = next;
      if (!mapsJson || !L) return; // init() utilisera le dernier ctx
      const name = targetMap();
      if (name !== curName) mountMap(name);
      else {
        fillMapSelect(name);
        if (lmap) buildMarkers();
      }
      applyPosition();
    },
    cleanup() {
      disposed = true;
      ro?.disconnect();
      for (const off of offs) off();
      teardownMap();
    },
  };
}
