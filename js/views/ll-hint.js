import { loyaltyHintCount } from '../quests.js';
import { h } from '../dom.js';

/** Bandeau « indique tes niveaux de loyauté », ou null s'il n'y a rien à signaler. */
export function loyaltyBanner(ctx) {
  if (!loyaltyHintCount(ctx.data.tasks, ctx.progress, ctx.tasksById)) return null;
  return h('p', { class: 'note ll-banner', role: 'note' },
    'Certaines quêtes dépendent de ton niveau de fidélité (LL) auprès des marchands — indique-le dans ',
    h('a', { href: '#reglages' }, 'Réglages'), '.');
}
