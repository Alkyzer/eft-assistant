// Espace réservé : la carte interactive (Leaflet) arrive avec la tâche 7.
import { h } from '../dom.js';

export function render(root, ctx) {
  const name = ctx.params.map ? ctx.mapName(ctx.params.map) : '';
  root.append(
    h('h1', { class: 'view-title' }, 'Carte'),
    h('div', { id: 'map-container', class: 'panel empty' },
      h('h2', {}, name || 'Aucune carte choisie'),
      h('p', { class: 'muted' }, 'Carte interactive — bientôt')));
}
