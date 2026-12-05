// EFT screenshot filename parsing and screenshots-folder watcher.
// Only file NAMES are read (never contents). Importable in Node: browser globals are
// touched only inside functions, guarded.

// Nombre C# float.ToString() : décimal ou notation exponentielle (-4.371139E-08).
const NUM = '(-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)';
const NAME_RE = new RegExp(
  '^(?:(\\d{4}-\\d{2}-\\d{2})\\[(\\d{2})-(\\d{2})\\])?' +
  `_?${NUM}, ${NUM}, ${NUM}` +
  `_${NUM}, ${NUM}, ${NUM}, ${NUM}_`
);

/**
 * Parse an EFT screenshot filename.
 * @returns {{date: string|null, x:number, y:number, z:number, yaw:number}|null}
 */
export function parseScreenshotName(name) {
  if (typeof name !== 'string') return null;
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [, d, hh, mm, x, y, z, qx, qy, qz, qw] = m;
  const [X, Y, Z, QX, QY, QZ, QW] = [x, y, z, qx, qy, qz, qw].map(Number);
  let yaw = Math.atan2(2 * (QW * QY + QX * QZ), 1 - 2 * (QY * QY + QX * QX)) * 180 / Math.PI;
  yaw = ((yaw % 360) + 360) % 360;
  return { date: d ? `${d} ${hh}:${mm}` : null, x: X, y: Y, z: Z, yaw };
}

export function isWatchSupported() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

const DB = 'eft-assistant', STORE = 'handles', KEY = 'screenshots';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveHandle(handle) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(handle, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadHandle() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

const POLL_MS = 1500;

/**
 * Surveille un dossier de captures : seuls les NOMS sont lus.
 * - start() mémorise les noms déjà présents (aucun getFile) ;
 * - chaque tick ne regarde que les noms nouveaux ; getFile() n'est appelé que pour eux
 *   (départager plusieurs captures nouvelles), jamais pour tout le dossier ;
 * - un compteur de génération annule un start() en cours quand stop() ou un autre start()
 *   arrive : un seul intervalle actif à la fois.
 */
export class FolderWatcher {
  /**
   * @param {(parsed: object, fileName: string) => void} onShot
   * @param {{setInterval?: Function, clearInterval?: Function}} [opts] injectable timers (tests)
   */
  constructor(onShot, opts = {}) {
    this.onShot = onShot;
    this._setInterval = opts.setInterval ?? ((f, ms) => setInterval(f, ms));
    this._clearInterval = opts.clearInterval ?? (t => clearInterval(t));
    this._timer = null;
    this._busy = false;
    this._gen = 0;
    this._seen = new Set();
  }

  /** Must be called from a user gesture. */
  async pick() {
    const handle = await window.showDirectoryPicker({ id: 'eft-shots', mode: 'read' });
    await saveHandle(handle);
    await this.start(handle);
  }

  /** @returns {Promise<boolean>} true when polling started */
  async resume() {
    const handle = await loadHandle();
    if (!handle) return false;
    let perm = await handle.queryPermission({ mode: 'read' });
    if (perm === 'prompt') {
      try { perm = await handle.requestPermission({ mode: 'read' }); }
      catch { return false; } // needs a user gesture
    }
    if (perm !== 'granted') return false;
    await this.start(handle);
    return true;
  }

  /**
   * Record the names already in the folder, then poll. Exported for tests.
   * @returns {Promise<boolean>} false if a later start()/stop() superseded this call
   */
  async start(handle) {
    this.stop();
    const gen = this._gen;
    const seen = new Set();
    try {
      for await (const e of handle.values()) {
        if (gen !== this._gen) return false;
        if (e.kind === 'file') seen.add(e.name);
      }
    } catch (err) {
      console.warn('FolderWatcher: initial scan failed', err);
    }
    if (gen !== this._gen) return false;
    this._handle = handle;
    this._seen = seen;
    this._busy = false;
    this._timer = this._setInterval(() => this._tick(), POLL_MS);
    return true;
  }

  async _tick() {
    if (this._busy || !this._handle) return;
    const gen = this._gen;
    const handle = this._handle;
    this._busy = true;
    try {
      const fresh = [];
      for await (const e of handle.values()) {
        if (e.kind !== 'file' || this._seen.has(e.name)) continue;
        this._seen.add(e.name);
        const parsed = parseScreenshotName(e.name);
        if (parsed) fresh.push({ e, parsed });
      }
      if (gen !== this._gen || !fresh.length) return;
      let best = fresh[fresh.length - 1];
      if (fresh.length > 1) {
        let bestT = -Infinity;
        for (const c of fresh) {
          let t = 0;
          try { t = (await c.e.getFile()).lastModified; } catch { /* fichier disparu */ }
          if (t >= bestT) { bestT = t; best = c; }
        }
      }
      if (gen !== this._gen) return;
      this.onShot(best.parsed, best.e.name);
    } catch (err) {
      console.warn('FolderWatcher: poll failed', err);
    } finally {
      if (gen === this._gen) this._busy = false;
    }
  }

  stop() {
    this._gen++;
    if (this._timer !== null) this._clearInterval(this._timer);
    this._timer = null;
    this._handle = null;
    this._busy = false;
  }
}
