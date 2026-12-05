// EFT screenshot filename parsing and screenshots-folder watcher.
// Only file NAMES are read (never contents). Importable in Node: browser globals are
// touched only inside functions, guarded.

const NAME_RE = new RegExp(
  '^(?:(\\d{4}-\\d{2}-\\d{2})\\[(\\d{2})-(\\d{2})\\])?' +
  '_?(-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?)' +
  '_(-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?)_'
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
    this._newest = 0;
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

  /** Record the newest existing file, then poll. Exported for tests. */
  async start(handle) {
    this.stop();
    this._handle = handle;
    this._busy = false;
    this._newest = 0;
    try {
      for await (const e of handle.values()) {
        if (e.kind !== 'file') continue;
        const f = await e.getFile();
        if (f.lastModified > this._newest) this._newest = f.lastModified;
      }
    } catch (err) {
      console.warn('FolderWatcher: initial scan failed', err);
    }
    this._timer = this._setInterval(() => this._tick(), POLL_MS);
  }

  async _tick() {
    if (this._busy || !this._handle) return;
    this._busy = true;
    try {
      let best = null;
      for await (const e of this._handle.values()) {
        if (e.kind !== 'file') continue;
        const parsed = parseScreenshotName(e.name);
        if (!parsed) continue;
        const f = await e.getFile();
        if (f.lastModified > this._newest && (!best || f.lastModified > best.t)) {
          best = { t: f.lastModified, parsed, name: e.name };
        }
      }
      if (best) {
        this._newest = best.t;
        this.onShot(best.parsed, best.name);
      }
    } catch (err) {
      console.warn('FolderWatcher: poll failed', err);
    } finally {
      this._busy = false;
    }
  }

  stop() {
    if (this._timer !== null) this._clearInterval(this._timer);
    this._timer = null;
  }
}
