/**
 * Onglet « Histoire » : les chapitres de l'histoire (overlay communautaire), en français,
 * avec objectifs à cocher (progress.story), prérequis entre chapitres et choix exclusifs.
 * ctx.story = { chapters (js/story.js storyChapters), fr (data/story-fr.json ou null) }.
 */
import { h } from '../dom.js';
import { chapterProgress, chapterStates, chapterText, choiceObjectives, closedObjectives, objectiveText, toggleObjective } from '../story.js';

const STATE_LABEL = { done: 'Terminé', available: 'Disponible', locked: 'Verrouillé' };
const safeUrl = u => (typeof u === 'string' && /^https:\/\/[^\s]+$/i.test(u) ? u : null);

// Chapitres ouverts / fermés par l'utilisateur (gardé entre deux rendus).
const ui = { open: new Map() };

const vo = t => (t?.vo ? h('span', { class: 'tag vo', title: 'Texte en version originale (non traduit)' }, '(VO)') : null);
const txt = t => [t.text, t.vo ? ' ' : null, vo(t)];

function objectiveItem(o, chapter, { done, closed, choices }, ctx) {
  const t = objectiveText(ctx.story.fr, o);
  const checked = done.has(o.id);
  const isClosed = closed.has(o.id);
  const id = `story-${o.id}`;
  return h('li', { class: ['story-obj', checked ? 'checked' : '', isClosed ? 'closed' : '', o.type === 'optional' ? 'optional' : ''].filter(Boolean).join(' ') },
    h('input', {
      type: 'checkbox', id, checked: checked || null, disabled: isClosed || null, 'data-focus-key': id,
      onchange: () => {
        const next = toggleObjective(ctx.progress, chapter, o.id);
        if (next === ctx.progress) return;
        const n = closedObjectives(chapter, new Set(next.story)).size - closed.size;
        ctx.setProgress(next);
        if (n > 0) ctx.toast(n > 1 ? `Choix exclusif : ${n} objectifs fermés` : 'Choix exclusif : l\'autre option est fermée');
      },
    }),
    h('label', { for: id },
      h('span', { class: 'obj-text' }, txt(t)),
      o.type === 'optional' ? h('span', { class: 'tag' }, 'facultatif') : null,
      choices.has(o.id) ? h('span', { class: 'tag excl' }, 'Choix exclusif') : null,
      o.endingId ? h('span', { class: 'tag ending' }, 'Mène à une fin') : null,
      isClosed ? h('span', { class: 'tag closed' }, 'fermé') : null,
      t.note ? h('span', { class: 'obj-note muted small' }, txt(t.note)) : null));
}

function chapterCard(c, st, ctx, done) {
  const t = chapterText(ctx.story.fr, c);
  const prog = chapterProgress(c, done);
  const closed = closedObjectives(c, done);
  const choices = choiceObjectives(c);
  const open = ui.open.has(c.id) ? ui.open.get(c.id) : st.state === 'available';
  const wiki = safeUrl(c.wikiLink);
  const objectives = [...c.objectives.filter(o => o.type === 'main'), ...c.objectives.filter(o => o.type !== 'main')];
  const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;

  return h('details', {
    class: `panel chapter state-${st.state}`, 'data-chapter': c.id, open: open || null,
    // Le « toggle » initial (attribut open) n'est pas un choix de l'utilisateur.
    ontoggle: e => { if (e.currentTarget.open !== open || ui.open.has(c.id)) ui.open.set(c.id, e.currentTarget.open); },
  },
  h('summary', { 'data-focus-key': `chapter-${c.id}` },
    h('span', { class: 'chapter-head' },
      h('span', { class: 'chapter-name' }, txt(t.name)),
      h('span', { class: `badge ${st.state}` }, STATE_LABEL[st.state])),
    h('span', { class: 'chapter-progress' },
      h('span', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(prog.total), 'aria-valuenow': String(prog.done), 'aria-label': 'Objectifs principaux terminés' },
        h('span', { class: 'fill', style: `width:${pct}%` })),
      h('span', { class: 'count small' }, `${prog.done} / ${prog.total}`))),
  h('div', { class: 'chapter-body' },
    st.state === 'locked' ? h('p', { class: 'reason blocked' }, `Nécessite : ${st.missing.join(', ')}`) : null,
    t.description ? h('p', {}, txt(t.description)) : null,
    t.activation || c.autoStart
      ? h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Comment le lancer : '),
        t.activation ? txt(t.activation) : 'démarre automatiquement.')
      : null,
    t.notes ? h('p', { class: 'note small' }, txt(t.notes)) : null,
    t.rewards ? h('p', { class: 'small rewards' }, h('span', { class: 'muted' }, 'Récompenses : '), txt(t.rewards)) : null,
    h('ul', { class: 'story-objectives' }, objectives.map(o => objectiveItem(o, c, { done, closed, choices }, ctx))),
    wiki ? h('div', { class: 'actions' }, h('a', { class: 'btn ghost', href: wiki, target: '_blank', rel: 'noopener' }, 'Wiki ↗')) : null));
}

export function render(root, ctx) {
  const chapters = ctx.story?.chapters || [];
  root.append(h('h1', { class: 'view-title' }, 'Histoire'));
  if (!chapters.length) {
    root.append(h('p', { class: 'panel empty muted' }, 'Chapitres d\'histoire indisponibles pour le moment.'));
    return;
  }
  const done = new Set(ctx.progress.story || []);
  const states = chapterStates(chapters, done);
  const finished = chapters.filter(c => states.get(c.id).state === 'done').length;
  root.append(
    h('p', { class: 'muted small' }, `${finished} / ${chapters.length} chapitres terminés. Cochez les objectifs au fil de votre progression ; les objectifs facultatifs ne sont pas requis.`),
    h('div', { class: 'chapters' }, chapters.map(c => chapterCard(c, states.get(c.id), ctx, done))));
}
