/**
 * Reconstitue, à partir de l'échantillon réel json-tarkov-dev-sample.json, les réponses des
 * points d'accès json.tarkov.dev ({gameMode}/tasks, maps, traders, *_fr, *_en, items_fr)
 * avec leur forme réelle ({ data, translations }). Utilisé par les tests et la vérif Playwright.
 */
import { readFileSync } from 'node:fs';

export const sample = JSON.parse(readFileSync(new URL('./json-tarkov-dev-sample.json', import.meta.url), 'utf8'));
export const customsLayers = JSON.parse(readFileSync(new URL('./json-customs-layers.json', import.meta.url), 'utf8'));

export function buildEndpoints(src = sample) {
  const s = structuredClone(src); // chaque appel est indépendant (les tests modifient le résultat)
  const tasks = Object.fromEntries(s.tasks.map(t => [t.id, t]));
  // Toutes les cartes (index) + Douanes complète ; la sortie payante échantillonnée à part
  // (firstExtractWithTransfer) est ajoutée aux sorties de Douanes.
  const customs = { ...s.mapCustoms, extracts: [...s.mapCustoms.extracts, s.firstExtractWithTransfer] };
  const maps = Object.fromEntries(s.mapIndex.map(m => [m.id, m.id === customs.id
    ? customs
    : { ...m, extracts: [], switches: [], spawns: [], transits: [] }]));
  return {
    tasks: { data: { tasks, questItems: {}, achievements: {}, prestige: [] }, translations: s.translationsPaths },
    tasks_fr: { data: s.tasks_fr },
    tasks_en: { data: {} },
    maps: { data: { maps, mobs: {}, lootContainers: {} }, translations: s.mapsTranslationsPaths },
    maps_fr: { data: s.maps_fr },
    maps_en: { data: {} },
    traders: { data: s.traders },
    traders_fr: { data: s.traders_fr },
    traders_en: { data: {} },
    items_fr: { data: s.items_fr },
  };
}

/**
 * Ajoute aux points d'accès (buildEndpoints) les calques réels de Douanes de
 * json-customs-layers.json : verrous, transits, boss (+ data.mobs), dangers, leviers,
 * armes fixes (+ data.stationaryWeapons) et les traductions maps_fr / items_fr associées.
 */
export function addCustomsLayers(ep, fx = customsLayers) {
  const f = structuredClone(fx);
  const customs = ep.maps.data.maps[f.customs.id];
  for (const k of ['locks', 'transits', 'bosses', 'hazards', 'stationaryWeapons', 'btrStops']) customs[k] = f.customs[k];
  // Leviers des sorties (déjà dans l'échantillon) gardés, levier du fixture ajouté s'il manque.
  const ids = new Set((customs.switches || []).map(s => s.id));
  customs.switches = [...(customs.switches || []), ...f.customs.switches.filter(s => !ids.has(s.id))];
  ep.maps.data.mobs = { ...ep.maps.data.mobs, ...f.mobs };
  ep.maps.data.stationaryWeapons = { ...ep.maps.data.stationaryWeapons, ...f.stationaryWeaponsDict };
  Object.assign(ep.maps_fr.data, f.maps_fr);
  Object.assign(ep.items_fr.data, f.items_fr);
  return ep;
}
