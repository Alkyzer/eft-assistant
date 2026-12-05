import { questState, completeWithPrereqs, uncomplete } from '../quests.js';
import { h, fold } from '../dom.js';
import { loyaltyBanner } from './ll-hint.js';

const FILTERS = [
  ['available', 'Disponibles'],
  ['blocked', 'Bloquées'],
  ['exclusive', 'Exclusives'],
  ['done', 'Terminées'],
];
const STATE_LABEL = { available: 'Disponible', blocked: 'Bloquée', exclusive: 'Exclusive', done: 'Terminée' };
const REQ_LABEL = { loyaltyLevel: 'LL', level: 'LL', reputation: 'réputation' };

// Conservés entre deux rendus (cocher une quête re-rend la vue).
const ui = { filter: 'available', trader: '', search: '' };

const nf = n => Number(n).toLocaleString('fr-FR');
const standing = n => Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'always' });

/** Résumé compact des récompenses principales, ou '' s'il n'y en a pas. */
export function rewardsText(t) {
  const r = t.finishRewards || {};
  const parts = [];
  if (t.experience > 0) parts.push(`${nf(t.experience)} XP`);
  for (const s of r.traderStanding || []) if (s?.trader?.name) parts.push(`${s.trader.name} ${standing(s.standing)}`);
  for (const i of r.items || []) if (i?.item?.name) parts.push(`${nf(i.count ?? 1)}× ${i.item.name}`);
  for (const o of r.offerUnlock || []) {
    if (o?.item?.name) parts.push(`Achat débloqué : ${o.item.name}${o.trader?.name ? ` (${o.trader.name} NF${o.level})` : ''}`);
  }
  return parts.join(' · ');
}

const safeUrl = u => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);

function card(t, st, ctx) {
  const { progress, tasksById, data } = ctx;
  const prereqs = (t.taskRequirements || [])
    .filter(r => Array.isArray(r.status) && r.status.includes('complete'))
    .map(r => r.task?.name ?? tasksById.get(r.task?.id)?.name)
    .filter(Boolean);
  const traderReqs = (t.traderRequirements || []).map(r =>
    `${r.trader?.name ?? '?'} : ${REQ_LABEL[r.requirementType] ?? r.requirementType} ${r.value}`);
  const wiki = safeUrl(t.wikiLink);
  const meta = [t.trader?.name, t.minPlayerLevel > 1 ? `niv. ${t.minPlayerLevel}` : null, t.factionName && t.factionName !== 'Any' ? t.factionName : null,
    t.kappaRequired ? 'Kappa' : null].filter(Boolean).join(' · ');

  const rewards = rewardsText(t);
  const done = st.state === 'done';
  const action = done
    ? h('button', {
      class: 'btn', type: 'button', 'data-focus-key': `undo-${t.id}`,
      onclick: () => {
        const next = uncomplete(t.id, progress, data.tasks);
        const n = progress.completed.length - next.completed.length;
        ctx.setProgress(next);
        ctx.toast(n > 1 ? `« ${t.name} » et ${n - 1} quête(s) suivante(s) décochées` : `« ${t.name} » décochée`);
      },
    }, 'Annuler')
    : h('button', {
      class: 'btn primary', type: 'button', 'data-focus-key': `done-${t.id}`,
      onclick: () => {
        const next = completeWithPrereqs(t.id, progress, tasksById);
        const n = next.completed.length - progress.completed.length;
        ctx.setProgress(next);
        ctx.toast(n > 1 ? `« ${t.name} » terminée, avec ${n - 1} prérequis` : `« ${t.name} » terminée`);
      },
    }, 'Terminée');

  return h('article', { class: `card state-${st.state}`, 'data-task': t.id },
    h('div', { class: 'card-head' },
      h('h3', {}, t.name),
      h('span', { class: `badge ${st.state}` }, STATE_LABEL[st.state])),
    h('p', { class: 'muted small' }, meta),
    st.reason ? h('p', { class: `reason ${st.state}` }, st.reason) : null,
    h('ul', { class: 'objectives' },
      (t.objectives || []).map(o => h('li', { class: o.optional ? 'optional' : '' },
        o.description, o.optional ? h('span', { class: 'muted small' }, ' (facultatif)') : null))),
    prereqs.length ? h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Prérequis : '), prereqs.join(', ')) : null,
    traderReqs.length ? h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Marchand : '), traderReqs.join(', ')) : null,
    rewards ? h('p', { class: 'small rewards' }, h('span', { class: 'muted' }, 'Récompenses : '), rewards) : null,
    h('div', { class: 'actions' },
      action,
      wiki ? h('a', { class: 'btn ghost', href: wiki, target: '_blank', rel: 'noopener' }, 'Wiki ↗') : null));
}

export function render(root, ctx) {
  const { data, progress, tasksById } = ctx;
  const states = new Map(data.tasks.map(t => [t.id, questState(t, progress, tasksById)]));
  const counts = { available: 0, blocked: 0, exclusive: 0, done: 0 };
  for (const s of states.values()) counts[s.state]++;
  const traders = [...new Set(data.tasks.map(t => t.trader?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  if (ui.trader && !traders.includes(ui.trader)) ui.trader = '';

  const list = h('div', { class: 'quest-list', 'aria-live': 'polite' });
  const renderList = () => {
    const q = fold(ui.search.trim());
    const shown = data.tasks
      .filter(t => states.get(t.id).state === ui.filter)
      .filter(t => !ui.trader || t.trader?.name === ui.trader)
      .filter(t => !q || fold([t.name, t.trader?.name, ...(t.objectives || []).map(o => o.description)].join(' ')).includes(q))
      .sort((a, b) => (a.minPlayerLevel ?? 0) - (b.minPlayerLevel ?? 0) || a.name.localeCompare(b.name, 'fr'));
    list.replaceChildren(...(shown.length
      ? shown.map(t => card(t, states.get(t.id), ctx))
      : [h('p', { class: 'panel empty muted' }, 'Aucune quête ne correspond.')]));
  };

  const filterBtns = FILTERS.map(([key, label]) => h('button', {
    class: `chip filter ${key}`, type: 'button', 'aria-pressed': String(ui.filter === key), 'data-focus-key': `filter-${key}`,
    onclick: e => {
      ui.filter = key;
      for (const b of filterBtns) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      renderList();
    },
  }, label, h('span', { class: 'count' }, String(counts[key]))));

  root.append(
    h('h1', { class: 'view-title' }, 'Quêtes'),
    loyaltyBanner(ctx),
    h('div', { class: 'quest-tools' },
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrer par état' }, filterBtns),
      h('div', { class: 'tool-row' },
        h('label', { class: 'field' },
          h('span', { class: 'sr-only' }, 'Marchand'),
          h('select', {
            'data-focus-key': 'trader',
            onchange: e => { ui.trader = e.target.value; renderList(); },
            value: ui.trader,
          }, h('option', { value: '' }, 'Tous les marchands'), traders.map(n => h('option', { value: n }, n)))),
        h('label', { class: 'field grow' },
          h('span', { class: 'sr-only' }, 'Rechercher'),
          h('input', {
            type: 'search', placeholder: 'Rechercher une quête, un objet…', autocomplete: 'off', 'data-focus-key': 'search',
            value: ui.search,
            oninput: e => { ui.search = e.target.value; renderList(); },
          })))),
    list);
  renderList();
}
