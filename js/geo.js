// Map geometry helpers, ported from tarkov-dev (src/pages/map/index.jsx).
// No Leaflet import: crsFor receives L. maps.json is NOT loaded here: every function
// that needs it takes the parsed array as an explicit parameter (`mapsJson`), so it
// works identically in the browser (fetch + JSON) and in Node tests (fs + JSON.parse).

/**
 * Interactive config of a map. Variants listed in a config's `altMaps`
 * (night-factory, ground-zero-21, the-lab-dark…) resolve to their parent's config.
 * @param {string} normalizedName e.g. 'customs'
 * @param {Array} mapsJson parsed data/maps.json
 * @returns {object|null} first entry of `.maps` with projection === 'interactive'
 */
export function mapConfig(normalizedName, mapsJson) {
  if (!normalizedName) return null;
  const interactive = x => x?.maps?.find(c => c.projection === 'interactive') ?? null;
  const m = mapsJson.find(x => x.normalizedName === normalizedName);
  if (interactive(m)) return interactive(m);
  for (const x of mapsJson) {
    const c = interactive(x);
    if (c?.altMaps?.includes(normalizedName)) return c;
  }
  return null;
}

/** Game position {x,z} -> [lat, lng] (the CRS does the rest). */
export function toLatLng(pos) {
  return [pos.z, pos.x];
}

/** Pure port of applyRotation. Input/output [lat, lng]; input lng is x, lat is y. */
export function rotate([lat, lng], deg) {
  if (!lng && !lat) return [0, 0];
  if (!deg) return [lat, lng];
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = lng, y = lat;
  return [x * s + y * c, x * c - y * s];
}

/** Port of getCRS. @param {object} cfg interactive map config @param {object} L Leaflet */
export function crsFor(cfg, L) {
  let scaleX = 1, scaleY = 1, marginX = 0, marginY = 0;
  if (cfg?.transform) {
    scaleX = cfg.transform[0];
    scaleY = cfg.transform[2] * -1;
    marginX = cfg.transform[1];
    marginY = cfg.transform[3];
  }
  const rot = cfg?.coordinateRotation;
  const ll = p => (Array.isArray(p) ? p : [p.lat, p.lng]);
  return L.extend({}, L.CRS.Simple, {
    transformation: new L.Transformation(scaleX, marginX, scaleY, marginY),
    projection: L.extend({}, L.Projection.LonLat, {
      project: latLng => {
        const [lat, lng] = rotate(ll(latLng), rot);
        return L.Projection.LonLat.project(L.latLng(lat, lng));
      },
      unproject: point => {
        const [lat, lng] = rotate(ll(L.Projection.LonLat.unproject(point)), -rot);
        return L.latLng(lat, lng);
      },
    }),
  });
}

/** Port of getBounds: config bounds [[x1,z1],[x2,z2]] -> [[lat,lng],[lat,lng]]. */
export function boundsFor(cfg) {
  const b = cfg?.bounds;
  if (!b) return undefined;
  return [[b[0][1], b[0][0]], [b[1][1], b[1][0]]];
}

const within = (b, x, z) =>
  x >= Math.min(b[0][0], b[1][0]) && x <= Math.max(b[0][0], b[1][0]) &&
  z >= Math.min(b[0][1], b[1][1]) && z <= Math.max(b[0][1], b[1][1]);

/**
 * First candidate map whose interactive bounds contain (x,z), else null (RF2).
 * @param {{x:number,z:number}} pos
 * @param {string[]} candidates normalized names
 * @param {Array} mapsJson parsed data/maps.json
 */
export function findMap(pos, candidates, mapsJson) {
  for (const name of candidates) {
    const cfg = mapConfig(name, mapsJson);
    if (cfg?.bounds && within(cfg.bounds, pos.x, pos.z)) return name;
  }
  return null;
}

/**
 * Name of the first layer with an extent containing height y (markerIsOnLayer logic:
 * y >= h0 && y < h1); null = ground level. Extents with `bounds` only match when the
 * optional `pos` {x,z} is given and inside one of them.
 */
export function floorFor(y, cfg, pos) {
  for (const layer of cfg?.layers ?? []) {
    for (const ext of layer.extents ?? []) {
      if (!(y >= ext.height[0] && y < ext.height[1])) continue;
      if (!ext.bounds) return layer.name;
      if (pos && ext.bounds.some(b => within(b, pos.x, pos.z))) return layer.name;
    }
  }
  return null;
}
