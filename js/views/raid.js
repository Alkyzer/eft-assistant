import { mapScores, questState, toBring } from '../quests.js';
import { h, objectiveMaps } from '../dom.js';
import { loyaltyBanner } from './ll-hint.js';

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

export function render(root, ctx) {
  const { data, progress, tasksById } = ctx;
  const scores = mapScores(data.tasks, progress, tasksById);
  root.append(h('h1', { class: 'view-title' }, 'Prochain raid'), loyaltyBanner(ctx));

  if (!scores.length) {
    root.append(
      h('div', { class: 'panel empty' },
        h('p', {}, 'Aucune quête disponible n’a d’objectif sur une carte.'),
        h('p', { class: 'muted' }, 'Vérifie ton niveau PMC dans les réglages, ou consulte la liste des quêtes.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => ctx.go('#quetes') }, 'Voir les quêtes'),
          h('button', { class: 'btn', type: 'button', onclick: () => ctx.go('#reglages') }, 'Réglages'))));
    return;
  }

  const selected = scores.find(s => s.map === ctx.params.map) || scores[0];
  const suggested = scores[0];

  root.append(
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Choisir une carte' },
      scores.map(s =>
        h('button', {
          class: `chip map-chip${s === suggested ? ' suggested' : ''}`,
          type: 'button',
          'aria-pressed': String(s === selected),
          'data-focus-key': `map-${s.map}`,
          onclick: () => ctx.go('#raid', { map: s.map }),
        },
        h('span', { class: 'chip-name' }, ctx.mapName(s.map)),
        h('span', { class: 'chip-count' }, plural(s.tasks.length, 'quête', 'quêtes')),
        s === suggested ? h('span', { class: 'tag accent' }, 'Suggérée') : null))));

  const tasks = selected.tasks;
  const bring = toBring(tasks, selected.map);

  const objectivesCol = h('section', { class: 'raid-objectives', 'aria-labelledby': 'raid-obj-title' },
    h('h2', { id: 'raid-obj-title' }, 'Objectifs'),
    tasks.map(t => {
      const st = questState(t, progress, tasksById);
      const objs = (t.objectives || [])
        .filter(o => objectiveMaps(t, o).includes(selected.map))
        .sort((a, b) => Number(a.optional) - Number(b.optional));
      return h('article', { class: 'card' },
        h('div', { class: 'card-head' },
          h('h3', {}, t.name),
          h('span', { class: 'muted small' }, t.trader?.name ?? '')),
        st.state === 'exclusive' ? h('p', { class: 'reason exclusive' }, st.reason) : null,
        h('ul', { class: 'objectives' },
          objs.map(o => h('li', { class: o.optional ? 'optional' : '' },
            o.description,
            o.optional ? h('span', { class: 'muted small' }, ' (facultatif)') : null))));
    }));

  const side = h('aside', { class: 'raid-side' },
    h('div', { class: 'panel map-head' },
      h('p', { class: 'eyebrow' }, selected === suggested ? 'Carte suggérée' : 'Carte choisie'),
      h('h2', { class: 'map-title' }, ctx.mapName(selected.map)),
      h('p', { class: 'muted' }, `${plural(tasks.length, 'quête avance', 'quêtes avancent')} sur cette carte`),
      bring.length ? null : h('p', { class: 'muted small' }, 'À emporter : rien de particulier.'),
      h('button', { class: 'btn primary block', type: 'button', onclick: () => ctx.go('#carte', { map: selected.map }) }, 'Ouvrir la carte')),
    bring.length
      ? h('section', { class: 'panel bring-panel', 'aria-labelledby': 'bring-title' },
        h('h2', { id: 'bring-title' }, 'À emporter'),
        h('ul', { class: 'bring' }, bring.map(name => h('li', {}, name))))
      : null);

  root.append(h('div', { class: 'raid-grid' }, side, objectivesCol));
}
