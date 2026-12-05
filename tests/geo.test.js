import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapConfig, toLatLng, rotate, crsFor, boundsFor, findMap, floorFor } from '../js/geo.js';

const maps = JSON.parse(readFileSync(new URL('../data/maps.json', import.meta.url), 'utf8'));
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('mapConfig returns the interactive config, or null', () => {
  const c = mapConfig('customs', maps);
  assert.equal(c.projection, 'interactive');
  assert.deepEqual(c.transform, [0.239, 168.65, 0.239, 136.35]);
  assert.equal(mapConfig('nope', maps), null);
});

test('toLatLng is [z, x]', () => {
  assert.deepEqual(toLatLng({ x: 3, y: 9, z: -7 }), [-7, 3]);
});

test('rotate([1,0],180) ~ [-1,0] (applyRotation semantics)', () => {
  const [lat, lng] = rotate([1, 0], 180);
  near(lat, -1); near(lng, 0);
  assert.ok(Array.isArray(rotate([1, 0], 180)));
  assert.deepEqual(rotate([2, 3], 0), [2, 3]);
  assert.deepEqual(rotate([0, 0], 90), [0, 0]);
  const [a, b] = rotate([0, 1], 90); // x=1,y=0 -> (rotatedY=1, rotatedX=0)
  near(a, 1); near(b, 0);
});

test('boundsFor swaps [x,z] into [lat,lng]', () => {
  const cfg = mapConfig('customs', maps);
  assert.deepEqual(boundsFor(cfg), [[-307, 698], [237, -372]]);
  assert.equal(boundsFor({}), undefined);
});

test('findMap: point inside customs only', () => {
  const b = n => mapConfig(n, maps).bounds;
  const inside = (p, bb) => p.x >= Math.min(bb[0][0], bb[1][0]) && p.x <= Math.max(bb[0][0], bb[1][0]) &&
    p.z >= Math.min(bb[0][1], bb[1][1]) && p.z <= Math.max(bb[0][1], bb[1][1]);
  const p = { x: 680, z: 0 };
  assert.ok(inside(p, b('customs')));
  assert.ok(!inside(p, b('woods')));
  assert.equal(findMap({ ...p, y: 0 }, ['woods', 'customs'], maps), 'customs');
});

test('RF2: findMap returns null outside every map, skips unknown maps', () => {
  assert.equal(findMap({ x: 99999, z: 99999 }, ['customs', 'woods'], maps), null);
  assert.equal(findMap({ x: 0, z: 0 }, ['nope'], maps), null);
});

test('floorFor on streets-of-tarkov', () => {
  const cfg = mapConfig('streets-of-tarkov', maps);
  assert.equal(floorFor(12, cfg), '2nd Floor');
  assert.equal(floorFor(0, cfg), null);
  assert.equal(floorFor(7, cfg), null); // bounded extent, no position given
  assert.equal(floorFor(7, cfg, { x: -175, z: 230 }), '2nd Floor');
  assert.equal(floorFor(7, cfg, { x: 0, z: 0 }), null);
});

test('crsFor builds Transformation and rotating projection', () => {
  let args;
  const L = {
    extend: (t, ...s) => Object.assign(t, ...s),
    latLng: (lat, lng) => ({ lat, lng }),
    CRS: { Simple: { kind: 'simple' } },
    Transformation: function (...a) { args = a; },
    Projection: { LonLat: { project: p => p, unproject: p => p } },
  };
  const cfg = mapConfig('customs', maps);
  const crs = crsFor(cfg, L);
  const t = cfg.transform;
  assert.deepEqual(args, [t[0], t[1], -t[2], t[3]]);
  assert.equal(crs.kind, 'simple');
  const r = crs.projection.project({ lat: 1, lng: 0 });
  near(r.lat, -1); near(r.lng, 0);
  const u = crs.projection.unproject({ lat: -1, lng: 0 });
  near(u.lat, 1); near(u.lng, 0);
});

test('M4: alt maps resolve to their parent interactive config', () => {
  assert.equal(mapConfig('night-factory', maps), mapConfig('factory', maps));
  assert.equal(mapConfig('ground-zero-21', maps), mapConfig('ground-zero', maps));
  assert.equal(mapConfig('the-lab-dark', maps), mapConfig('the-lab', maps));
  assert.ok(mapConfig('night-factory', maps).bounds);
  assert.equal(mapConfig(undefined, maps), null);
});
