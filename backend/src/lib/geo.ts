/**
 * Geodesic helpers for WGS84 (EPSG:4326) GeoJSON.
 *
 * Area: spherical polygon area on the authalic sphere (R = 6 371 007.2 m), the
 * sphere with the same total surface area as the WGS84 ellipsoid. For field-sized
 * polygons the difference from a true ellipsoidal area is below about 0.5%.
 * Formula: Chamberlain & Duquette (2007), "Some algorithms for polygons on a sphere".
 *
 * Distance: haversine on the mean sphere (R = 6 371 008.8 m).
 * Both are documented approximations; a survey-grade module can replace them.
 */
export const AUTHALIC_RADIUS_M = 6371007.2;
export const MEAN_RADIUS_M = 6371008.8;

export type Position = [number, number] | [number, number, number];
export type Ring = Position[];

export interface Geometry {
  type: string;
  coordinates: any;
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Signed-insensitive area of a single linear ring in m². */
export function ringArea(ring: Ring): number {
  const n = ring.length;
  if (n < 4) return 0;
  let total = 0;
  for (let i = 0; i < n - 1; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % (n - 1)];
    const p3 = ring[(i + 2) % (n - 1)];
    total += (rad(p3[0]) - rad(p1[0])) * Math.sin(rad(p2[1]));
  }
  return Math.abs((total * AUTHALIC_RADIUS_M * AUTHALIC_RADIUS_M) / 2);
}

export function polygonArea(rings: Ring[]): number {
  if (!rings.length) return 0;
  let a = ringArea(rings[0]);
  for (let i = 1; i < rings.length; i++) a -= ringArea(rings[i]);
  return Math.max(a, 0);
}

export function geometryArea(g: Geometry): number {
  if (g.type === 'Polygon') return polygonArea(g.coordinates);
  if (g.type === 'MultiPolygon') return (g.coordinates as Ring[][]).reduce((s, p) => s + polygonArea(p), 0);
  return 0;
}

export function distance(a: Position, b: Position): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * MEAN_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineLength(coords: Position[]): number {
  let s = 0;
  for (let i = 1; i < coords.length; i++) s += distance(coords[i - 1], coords[i]);
  return s;
}

export function geometryLength(g: Geometry): number {
  if (g.type === 'LineString') return lineLength(g.coordinates);
  if (g.type === 'MultiLineString') return (g.coordinates as Position[][]).reduce((s, l) => s + lineLength(l), 0);
  if (g.type === 'Polygon') return lineLength((g.coordinates as Ring[])[0]);
  if (g.type === 'MultiPolygon') return (g.coordinates as Ring[][]).reduce((s, p) => s + lineLength(p[0]), 0);
  return 0;
}

export function bbox(g: Geometry): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const visit = (c: any) => {
    if (typeof c[0] === 'number') {
      minX = Math.min(minX, c[0]); maxX = Math.max(maxX, c[0]);
      minY = Math.min(minY, c[1]); maxY = Math.max(maxY, c[1]);
    } else c.forEach(visit);
  };
  visit(g.coordinates);
  return [minX, minY, maxX, maxY];
}

// ----------------------------------------------------------------- validation
function validPosition(p: any): p is Position {
  return Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every((v: any) => typeof v === 'number' && isFinite(v))
    && p[0] >= -180 && p[0] <= 180 && p[1] >= -90 && p[1] <= 90;
}

function segmentsIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  const o = (p: Position, q: Position, r: Position) => {
    const v = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
    return Math.abs(v) < 1e-15 ? 0 : v > 0 ? 1 : 2;
  };
  const on = (p: Position, q: Position, r: Position) =>
    q[0] <= Math.max(p[0], r[0]) && q[0] >= Math.min(p[0], r[0]) && q[1] <= Math.max(p[1], r[1]) && q[1] >= Math.min(p[1], r[1]);
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && on(a, c, b)) || (o2 === 0 && on(a, d, b)) || (o3 === 0 && on(c, a, d)) || (o4 === 0 && on(c, b, d));
}

/** O(n²) self-intersection check; adequate for field boundaries (hundreds of vertices). */
export function ringSelfIntersects(ring: Ring): boolean {
  const n = ring.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // adjacent edges share a vertex
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

export function validateGeometry(g: any): string[] {
  const errors: string[] = [];
  if (!g || typeof g !== 'object') return ['geometry must be an object'];
  const checkRing = (ring: any, label: string) => {
    if (!Array.isArray(ring) || ring.length < 4) { errors.push(`${label}: a ring needs at least 4 positions`); return; }
    if (!ring.every(validPosition)) { errors.push(`${label}: invalid or out-of-range coordinate (expect [lng, lat] in WGS84)`); return; }
    const f = ring[0], l = ring[ring.length - 1];
    if (f[0] !== l[0] || f[1] !== l[1]) errors.push(`${label}: ring is not closed (first and last positions differ)`);
    else if (ringSelfIntersects(ring)) errors.push(`${label}: ring self-intersects`);
  };
  switch (g.type) {
    case 'Point':
      if (!validPosition(g.coordinates)) errors.push('Point: invalid coordinate');
      break;
    case 'MultiPoint':
    case 'LineString':
      if (!Array.isArray(g.coordinates) || !g.coordinates.every(validPosition)) errors.push(`${g.type}: invalid coordinates`);
      else if (g.type === 'LineString' && g.coordinates.length < 2) errors.push('LineString: needs at least 2 positions');
      break;
    case 'MultiLineString':
      if (!Array.isArray(g.coordinates)) errors.push('MultiLineString: invalid coordinates');
      else g.coordinates.forEach((l: any, i: number) => { if (!Array.isArray(l) || l.length < 2 || !l.every(validPosition)) errors.push(`line ${i}: invalid`); });
      break;
    case 'Polygon':
      if (!Array.isArray(g.coordinates) || !g.coordinates.length) errors.push('Polygon: no rings');
      else g.coordinates.forEach((r: any, i: number) => checkRing(r, i === 0 ? 'outer ring' : `hole ${i}`));
      break;
    case 'MultiPolygon':
      if (!Array.isArray(g.coordinates)) errors.push('MultiPolygon: invalid coordinates');
      else g.coordinates.forEach((p: any, pi: number) => (p || []).forEach((r: any, i: number) => checkRing(r, `polygon ${pi} ring ${i}`)));
      break;
    default:
      errors.push(`unsupported geometry type: ${g.type}`);
  }
  return errors;
}

/** Validate a GeoJSON object (Geometry, Feature or FeatureCollection). */
export function validateGeoJSON(obj: any): { valid: boolean; errors: string[]; featureCount: number } {
  const errors: string[] = [];
  let featureCount = 0;
  if (obj && obj.crs && obj.crs.properties && obj.crs.properties.name && !/4326|CRS84/i.test(obj.crs.properties.name)) {
    errors.push(`unsupported CRS ${obj.crs.properties.name}: reproject to WGS84 (EPSG:4326) before import`);
  }
  if (!obj || typeof obj !== 'object') errors.push('not a JSON object');
  else if (obj.type === 'FeatureCollection') {
    if (!Array.isArray(obj.features)) errors.push('FeatureCollection.features must be an array');
    else obj.features.forEach((f: any, i: number) => {
      featureCount++;
      if (!f || f.type !== 'Feature') errors.push(`feature ${i}: type must be "Feature"`);
      else validateGeometry(f.geometry).forEach((e) => errors.push(`feature ${i}: ${e}`));
    });
  } else if (obj.type === 'Feature') {
    featureCount = 1;
    validateGeometry(obj.geometry).forEach((e) => errors.push(e));
  } else {
    featureCount = 1;
    validateGeometry(obj).forEach((e) => errors.push(e));
  }
  return { valid: errors.length === 0, errors, featureCount };
}

/**
 * Project lng/lat to local east/north metres around an origin (equirectangular).
 * Used to hand field boundaries to the 2D/3D designers. Error is negligible
 * (< 0.1%) for extents of a few kilometres.
 */
export function toLocalMetres(p: Position, origin: Position): [number, number] {
  const x = rad(p[0] - origin[0]) * MEAN_RADIUS_M * Math.cos(rad(origin[1]));
  const y = rad(p[1] - origin[1]) * MEAN_RADIUS_M;
  return [x, y];
}

export function fromLocalMetres(xy: [number, number], origin: Position): [number, number] {
  const lat = origin[1] + (xy[1] / MEAN_RADIUS_M) * (180 / Math.PI);
  const lng = origin[0] + (xy[0] / (MEAN_RADIUS_M * Math.cos(rad(origin[1])))) * (180 / Math.PI);
  return [lng, lat];
}


// ------------------------------------------------------------------ simple spatial analysis (FR-005)

/** Ray casting on lon/lat; adequate for field-sized polygons away from the poles and the antimeridian. */
export function pointInRing(p: Position, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Point in Polygon / MultiPolygon, holes excluded. */
export function pointInGeometry(p: Position, g: Geometry): boolean {
  const polys: Ring[][] = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some((rings) => rings.length > 0 && pointInRing(p, rings[0]) && !rings.slice(1).some((h) => pointInRing(p, h)));
}

/** All positions of any geometry, flattened. */
export function positionsOf(g: Geometry): Position[] {
  const out: Position[] = [];
  const walk = (c: any) => { if (typeof c[0] === 'number') out.push(c as Position); else for (const x of c) walk(x); };
  if (g && g.coordinates) walk(g.coordinates);
  return out;
}

/** Vertex centroid (representative point for "within" tests of small features). */
export function vertexCentroid(g: Geometry): Position {
  const ps = positionsOf(g);
  const closed = (g.type === 'Polygon' || g.type === 'MultiPolygon');
  const use = closed ? ps.filter((_, i) => i > 0 || ps.length < 2) : ps; // drop the duplicated ring start once
  const n = use.length || 1;
  return [use.reduce((s, p) => s + p[0], 0) / n, use.reduce((s, p) => s + p[1], 0) / n];
}

/** Shortest distance in metres from a point to a geometry's vertices and segments (0 when inside a polygon). */
export function distanceToGeometry(p: Position, g: Geometry): number {
  if ((g.type === 'Polygon' || g.type === 'MultiPolygon') && pointInGeometry(p, g)) return 0;
  const lines: Position[][] = g.type === 'Point' ? [[g.coordinates]] : g.type === 'MultiPoint' ? g.coordinates.map((c: Position) => [c])
    : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' || g.type === 'Polygon' ? g.coordinates
      : g.type === 'MultiPolygon' ? [].concat(...g.coordinates) : [];
  let best = Infinity;
  for (const line of lines) {
    const pts = line.map((q) => toLocalMetres(q, p));
    if (pts.length === 1) best = Math.min(best, Math.hypot(pts[0][0], pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const t = L2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/**
 * How far (metres) polygon `inner` reaches outside polygon `outer`: 0 when it lies inside (shared edges count as
 * inside). Every edge of `inner` is sampled, so it also catches an edge that crosses a notch of a non-convex `outer`
 * between two inside vertices. Linear interpolation in lon/lat is adequate at field and farm scale.
 */
export function distanceOutside(inner: Geometry, outer: Geometry, samplesPerEdge = 24): number {
  const rings: Ring[] = inner.type === 'Polygon' ? inner.coordinates : inner.type === 'MultiPolygon' ? [].concat(...inner.coordinates) : [];
  let worst = 0;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1], b = ring[i];
      for (let k = 0; k < samplesPerEdge; k++) {
        const t = k / samplesPerEdge;
        worst = Math.max(worst, distanceToGeometry([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], outer));
      }
    }
  }
  return worst;
}
