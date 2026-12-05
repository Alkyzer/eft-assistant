import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScreenshotName, FolderWatcher, isWatchSupported } from '../js/screenshot.js';

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const N1 = '2026-12-05[10-12]_123.45, 2.10, -67.89_0.0, 0.70711, 0.0, 0.70711_12.34 (0).png';

test('RF1: parses coordinates, date and yaw', () => {
  const p = parseScreenshotName(N1);
  assert.equal(p.x, 123.45);
  assert.equal(p.y, 2.1);
  assert.equal(p.z, -67.89);
  assert.equal(p.date, '2026-12-05 10:12');
  near(p.yaw, 90, 0.01);
});

test('RF1: .jpg with (1) suffix and no suffix parse', () => {
  assert.equal(parseScreenshotName(N1.replace('(0).png', '(1).jpg')).x, 123.45);
  assert.equal(parseScreenshotName(N1.replace(' (0).png', '.png')).z, -67.89);
});

test('RF1: all-negative coordinates parse; yaw normalized to 0-360', () => {
  const p = parseScreenshotName('2026-12-05[10-12]_-5.0, -1.2, -3.3_0.0, -0.70711, 0.0, 0.70711_1.0 (0).png');
  assert.equal(p.x, -5);
  assert.equal(p.y, -1.2);
  assert.equal(p.z, -3.3);
  near(p.yaw, 270, 0.01);
  assert.ok(p.yaw >= 0 && p.yaw < 360);
});

test('RF1: non-EFT names return null; missing date gives null date', () => {
  assert.equal(parseScreenshotName("Capture d'écran 2026.png"), null);
  assert.equal(parseScreenshotName(''), null);
  assert.equal(parseScreenshotName(null), null);
  assert.equal(parseScreenshotName('_1, 2, 3_0, 0, 0, 1_5 (0).png').date, null);
});

test('isWatchSupported is false in Node', () => {
  assert.equal(isWatchSupported(), false);
});

function fakeEnv() {
  let tick = null;
  const files = new Map();
  const handle = {
    async *values() {
      for (const [name, lastModified] of files) yield { kind: 'file', name, getFile: async () => ({ lastModified }) };
    },
  };
  const timers = { setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; } };
  const isRunning = () => tick !== null;
  return { files, handle, timers, isRunning, tick: () => tick() };
}

test('FolderWatcher reports only new parsable files, once', async () => {
  const env = fakeEnv();
  env.files.set(N1, 100);
  const got = [];
  const w = new FolderWatcher((p, n) => got.push([p, n]), env.timers);
  await w.start(env.handle);
  await env.tick();
  assert.equal(got.length, 0, 'existing not reported');

  env.files.set("Capture d'écran.png", 200);
  await env.tick();
  assert.equal(got.length, 0, 'non-parsable ignored');

  const n2 = N1.replace('123.45', '9.5');
  env.files.set(n2, 300);
  await env.tick();
  assert.equal(got.length, 1);
  assert.equal(got[0][1], n2);
  assert.equal(got[0][0].x, 9.5);
  await env.tick();
  assert.equal(got.length, 1, 'not reported twice');

  assert.equal(env.isRunning(), true);
  w.stop();
  assert.equal(env.isRunning(), false);
});

test('FolderWatcher reports newest only and swallows errors', async () => {
  const env = fakeEnv();
  const got = [];
  const w = new FolderWatcher((p, n) => got.push(n), env.timers);
  await w.start(env.handle);
  const a = N1.replace('123.45', '1.0'), b = N1.replace('123.45', '2.0');
  env.files.set(a, 10); env.files.set(b, 20);
  await env.tick();
  assert.deepEqual(got, [b]);
  const warn = console.warn; console.warn = () => {};
  env.handle.values = () => { throw new Error('boom'); };
  await env.tick();
  console.warn = warn;
  assert.equal(got.length, 1);
  w.stop();
});

test('M2: exponent notation in coordinates and quaternion parses', () => {
  const p = parseScreenshotName('2026-12-05[10-12]_1.5E+02, 2.1, -6.7e1_-4.371139E-08, 0.7071068, 1E-07, 0.7071068_14.52 (0).png');
  assert.ok(p);
  assert.equal(p.x, 150);
  assert.equal(p.z, -67);
  assert.ok(Math.abs(p.yaw - 90) < 1e-3);
});

function countingEnv(names) {
  const stats = { getFile: 0 };
  const files = new Map(names.map((n, i) => [n, i]));
  let release = null;
  const handle = {
    gate: null,
    async *values() {
      for (const [name, lastModified] of files) {
        if (handle.gate) await handle.gate;
        yield { kind: 'file', name, getFile: async () => { stats.getFile++; return { lastModified }; } };
      }
    },
  };
  const ticks = new Set();
  const timers = {
    setInterval: fn => { ticks.add(fn); return fn; },
    clearInterval: fn => { ticks.delete(fn); },
  };
  return { files, handle, stats, ticks, timers, hold: () => { handle.gate = new Promise(r => { release = r; }); }, release: () => { handle.gate = null; release(); } };
}

test('I4: start never stats files; a tick stats only new names', async () => {
  const many = Array.from({ length: 500 }, (_, i) => N1.replace('123.45', String(i)));
  const env = countingEnv(many);
  const got = [];
  const w = new FolderWatcher((p, n) => got.push(n), env.timers);
  await w.start(env.handle);
  assert.equal(env.stats.getFile, 0);
  const tick = [...env.ticks][0];
  await tick();
  assert.equal(env.stats.getFile, 0);
  assert.equal(got.length, 0);
  const fresh = N1.replace('123.45', '9999');
  env.files.set(fresh, 1e9);
  await tick();
  assert.deepEqual(got, [fresh]);
  assert.equal(env.stats.getFile, 0, 'single new file: name is enough');
  const a = N1.replace('123.45', '7001'), b = N1.replace('123.45', '7002');
  env.files.set(b, 2e9); env.files.set(a, 1e9);
  await tick();
  assert.deepEqual(got, [fresh, b]);
  assert.equal(env.stats.getFile, 2, 'only the two new files');
  w.stop();
});

test('I4: concurrent starts leave exactly one interval', async () => {
  const env = countingEnv([N1]);
  const w = new FolderWatcher(() => {}, env.timers);
  env.hold();
  const first = w.start(env.handle);
  const second = w.start(env.handle);
  env.release();
  assert.deepEqual(await Promise.all([first, second]), [false, true]);
  assert.equal(env.ticks.size, 1);
  w.stop();
  assert.equal(env.ticks.size, 0);
});

test('I4: stop() during the initial scan cancels start', async () => {
  const env = countingEnv([N1]);
  const w = new FolderWatcher(() => {}, env.timers);
  env.hold();
  const p = w.start(env.handle);
  w.stop();
  env.release();
  assert.equal(await p, false);
  assert.equal(env.ticks.size, 0);
});
