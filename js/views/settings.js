import { exportCode, importCode, MIN_LOYALTY, MAX_LOYALTY } from '../progress.js';
import { traderList, loyaltyOf, minLoyaltyFromQuests } from '../quests.js';
import { h } from '../dom.js';
import { isWatchSupported } from '../screenshot.js';
import { startWatch, getStatus, onStatus, statusText } from '../locator.js';

function select(id, label, value, options, onchange, attrs = {}) {
  return h('div', { class: 'field' },
    h('label', { for: id }, label),
    h('select', { id, 'data-focus-key': id, ...attrs, onchange: e => onchange(e.target.value), value },
      options.map(([v, l]) => h('option', { value: v }, l))));
}

const LL_OPTIONS = Array.from({ length: MAX_LOYALTY - MIN_LOYALTY + 1 }, (_, i) => [String(MIN_LOYALTY + i), `LL ${MIN_LOYALTY + i}`]);

/** Un sélecteur de niveau de fidélité (1–4) par marchand présent dans les données. */
function loyaltySection(ctx, setSettings) {
  const { progress } = ctx;
  const traders = traderList(ctx.data?.tasks);
  return h('section', { class: 'panel', 'aria-labelledby': 'set-loyalty' },
    h('h2', { id: 'set-loyalty' }, 'Fidélité des marchands'),
    h('p', { class: 'small muted' }, 'Niveau de fidélité (LL) atteint chez chaque marchand : les quêtes qui demandent plus sont bloquées.'),
    traders.length
      ? h('div', { class: 'll-grid' }, traders.map((t, i) => {
        const trader = { id: t.key, name: t.name };
        const min = minLoyaltyFromQuests(progress, trader, ctx.tasksById);
        const field = select(`set-ll-${i}`, t.name,
          String(loyaltyOf(progress, trader)), LL_OPTIONS,
          v => setSettings({ loyalty: { ...(progress.settings.loyalty || {}), [t.key]: Number(v) } }),
          { 'data-trader': t.key });
        if (min > loyaltyOf(progress, trader)) {
          field.append(h('span', { class: 'small muted ll-min', 'data-ll-min': t.key }, `(au moins ${min} d’après tes quêtes)`));
        }
        return field;
      }))
      : h('p', { class: 'small muted' }, 'Aucun marchand dans les données.'));
}

export function render(root, ctx) {
  const { progress } = ctx;
  const s = progress.settings;
  const setSettings = patch => ctx.setProgress({ ...progress, settings: { ...s, ...patch } });

  const level = h('input', {
    id: 'set-level', type: 'number', min: '1', max: '79', step: '1', inputmode: 'numeric', 'data-focus-key': 'set-level',
    value: String(s.level),
    onchange: e => {
      const n = Math.round(Number(e.target.value));
      if (!Number.isFinite(n) || e.target.value === '') { e.target.value = String(s.level); return; }
      const clamped = Math.min(79, Math.max(1, n));
      if (clamped !== s.level) setSettings({ level: clamped });
      else e.target.value = String(s.level);
    },
  });

  const code = exportCode(progress);
  const exportArea = h('textarea', { id: 'export-code', readonly: true, rows: '3', spellcheck: 'false', value: code });
  const copyMsg = h('p', { class: 'small muted', role: 'status' });
  const copyBtn = h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(code);
        copyMsg.textContent = 'Code copié.';
      } catch {
        exportArea.focus();
        exportArea.select();
        copyMsg.textContent = 'Copie automatique refusée : le code est sélectionné, copie-le avec Ctrl+C (ou appui long).';
      }
    },
  }, 'Copier');

  const importArea = h('textarea', { id: 'import-code', rows: '3', spellcheck: 'false', placeholder: 'EFT1:…' });
  const importMsg = h('p', { class: 'small error-text', role: 'alert' });
  const importBtn = h('button', {
    class: 'btn primary', type: 'button',
    onclick: () => {
      let p;
      try {
        p = importCode(importArea.value);
      } catch (e) {
        importMsg.textContent = e.message || 'Code invalide';
        importArea.setAttribute('aria-invalid', 'true');
        return;
      }
      ctx.setProgress(p);
      ctx.toast('Progression importée');
    },
  }, 'Importer');

  const supported = isWatchSupported();
  const shotBtn = h('button', {
    id: 'screenshot-folder-btn', class: 'btn', type: 'button', disabled: !supported,
    onclick: () => startWatch(),
  }, 'Dossier de captures');
  const shotStatus = h('p', { class: 'small muted', role: 'status' });
  const showStatus = st => { shotStatus.textContent = statusText(st); shotBtn.disabled = !supported || st === 'pending'; };
  showStatus(getStatus());
  const off = onStatus(showStatus);

  root.append(
    h('h1', { class: 'view-title' }, 'Réglages'),
    h('div', { class: 'settings-grid' },
      h('section', { class: 'panel', 'aria-labelledby': 'set-pmc' },
        h('h2', { id: 'set-pmc' }, 'Personnage'),
        h('div', { class: 'field' }, h('label', { for: 'set-level' }, 'Niveau PMC (1–79)'), level),
        select('set-faction', 'Faction', s.faction, [['USEC', 'USEC'], ['BEAR', 'BEAR']], v => setSettings({ faction: v })),
        select('set-mode', 'Mode de jeu', s.gameMode, [['regular', 'PvP'], ['pve', 'PvE']], v => setSettings({ gameMode: v })),
        h('p', { class: 'small muted' }, ctx.dataLabel)),
      loyaltySection(ctx, setSettings),
      h('section', { class: 'panel', 'aria-labelledby': 'set-transfer' },
        h('h2', { id: 'set-transfer' }, 'Transférer ma progression'),
        h('div', { class: 'field' }, h('label', { for: 'export-code' }, 'Code à copier sur l’autre appareil'), exportArea),
        h('div', { class: 'actions' }, copyBtn), copyMsg,
        h('div', { class: 'field' }, h('label', { for: 'import-code' }, 'Coller un code reçu'), importArea),
        h('div', { class: 'actions' }, importBtn), importMsg),
      h('section', { class: 'panel', 'aria-labelledby': 'set-shots' },
        h('h2', { id: 'set-shots' }, 'Dossier de captures'),
        h('p', { class: 'small muted' }, 'Le site lit uniquement le nom des captures d’écran pour te situer sur la carte.'),
        h('p', { class: 'small muted' }, 'Choisis le dossier Documents\\Escape from Tarkov\\Screenshots : chaque nouvelle capture ouvre la carte à ta position.'),
        shotBtn, shotStatus)));
  return () => off();
}
