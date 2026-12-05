import { firNeeds } from '../quests.js';
import { h } from '../dom.js';

function rows(needs) {
  return needs.map(n => h('tr', { class: n.urgent ? 'urgent' : '' },
    h('td', {},
      h('span', { class: 'item-name' }, n.item.name),
      ' ', h('span', { class: 'badge fir', title: 'Trouvé en raid' }, 'FIR')),
    h('td', { class: 'num' }, `×${n.count}`),
    h('td', { class: 'small' }, n.tasks.join(', '))));
}

export function render(root, ctx) {
  const needs = firNeeds(ctx.data.tasks, ctx.progress);
  root.append(
    h('h1', { class: 'view-title' }, 'À garder (FIR)'),
    h('p', { class: 'muted intro' }, 'Objets trouvés en raid à ne pas vendre : ils serviront à des quêtes pas encore terminées.'));
  if (!needs.length) {
    root.append(h('p', { class: 'panel empty muted' }, 'Rien à garder pour l’instant.'));
    return;
  }
  const urgent = needs.filter(n => n.urgent);
  const later = needs.filter(n => !n.urgent);
  const group = (label, list, cls) => list.length
    ? h('tbody', { class: cls },
      h('tr', { class: 'group' }, h('th', { colspan: '3', scope: 'colgroup' }, label)),
      rows(list))
    : null;
  root.append(h('div', { class: 'table-wrap' },
    h('table', { class: 'fir' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Objet'),
        h('th', { scope: 'col', class: 'num' }, 'Qté'),
        h('th', { scope: 'col' }, 'Pour'))),
      group('Quêtes disponibles — à garder dès maintenant', urgent, 'now'),
      group('Quêtes à venir', later, 'later'))));
}
