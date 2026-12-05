/**
 * Cycle de vie des vues (aucune dépendance au DOM réel : `root` doit seulement
 * offrir `replaceChildren()`).
 *
 * `view.render(root, ctx)` peut renvoyer :
 *   - rien : la vue est reconstruite à chaque rendu ;
 *   - une fonction : appelée comme `cleanup()` avant que la vue soit démontée ;
 *   - un objet `{ cleanup?(), update?(ctx) }` : si `update` existe, un nouveau rendu
 *     du MÊME onglet appelle `update(ctx)` au lieu de reconstruire la vue.
 * Changer d'onglet appelle `cleanup()` de l'ancienne vue, vide `root`, puis monte la nouvelle.
 */
function normalize(ret) {
  if (typeof ret === 'function') return { cleanup: ret };
  if (ret && typeof ret === 'object') return ret;
  return {};
}

function safe(fn, ...args) {
  try { fn(...args); } catch (e) { console.error(e); }
}

export function createViewHost(root) {
  let current = null; // { key, handle }
  return {
    /** Affiche la vue `view` sous la clé `key`. Renvoie 'update' ou 'mount'. */
    show(key, view, ctx) {
      if (current && current.key === key && typeof current.handle.update === 'function') {
        current.handle.update(ctx);
        return 'update';
      }
      if (current?.handle.cleanup) safe(current.handle.cleanup);
      current = null;
      root.replaceChildren();
      current = { key, handle: normalize(view.render(root, ctx)) };
      return 'mount';
    },
    get key() { return current?.key ?? null; },
  };
}
