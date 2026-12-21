/**
 * ESRI shapefile reader (.shp geometry + .dbf attributes + optional .prj / .cpg),
 * per the ESRI Shapefile Technical Description (1998) and dBASE III/IV record layout.
 * Point, PolyLine, Polygon and MultiPoint, including their Z and M variants (x/y kept).
 * Polygons: clockwise rings are outer rings, counter-clockwise rings are holes; output
 * follows GeoJSON (RFC 7946) winding: outer counter-clockwise, holes clockwise.
 */

const TYPE_NAMES: Record<number, string> = { 0: 'Null', 1: 'Point', 3: 'PolyLine', 5: 'Polygon', 8: 'MultiPoint' };
const base = (t: number) => (t > 20 ? t - 20 : t > 10 ? t - 10 : t); // Z = +10, M = +20

function signedArea(ring: number[][]) {
  let s = 0;
  // sum over edges j -> i of (x_i - x_j)(y_i + y_j): positive for clockwise rings (y up)
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[i][0] - ring[j][0]) * (ring[i][1] + ring[j][1]);
  return s / 2;
}
function inRing(pt: number[], ring: number[][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function readShp(buf: Buffer): (any | null)[] {
  if (buf.length < 100 || buf.readInt32BE(0) !== 9994) throw new RangeError('not a .shp file');
  const fileType = base(buf.readInt32LE(32));
  if (!TYPE_NAMES[fileType]) throw new RangeError(`shape type ${buf.readInt32LE(32)} is not supported (MultiPatch)`);
  const end = Math.min(buf.length, buf.readInt32BE(24) * 2);
  const geoms: (any | null)[] = [];
  let p = 100;
  while (p + 8 <= end) {
    const len = buf.readInt32BE(p + 4) * 2;
    const c = p + 8;
    p = c + len;
    if (p > buf.length) throw new RangeError('truncated .shp record');
    const t = base(buf.readInt32LE(c));
    if (t === 0) { geoms.push(null); continue; }
    if (t === 1) { geoms.push({ type: 'Point', coordinates: [buf.readDoubleLE(c + 4), buf.readDoubleLE(c + 12)] }); continue; }
    if (t === 8) {
      const n = buf.readInt32LE(c + 36);
      const pts: number[][] = []; for (let i = 0; i < n; i++) pts.push([buf.readDoubleLE(c + 40 + i * 16), buf.readDoubleLE(c + 48 + i * 16)]);
      geoms.push({ type: 'MultiPoint', coordinates: pts }); continue;
    }
    if (t !== 3 && t !== 5) throw new RangeError(`unsupported record shape type ${t}`);
    const nParts = buf.readInt32LE(c + 36), nPts = buf.readInt32LE(c + 40);
    if (nParts < 1 || nPts < 1 || c + 44 + nParts * 4 + nPts * 16 > buf.length) throw new RangeError('corrupt .shp record');
    const starts: number[] = []; for (let i = 0; i < nParts; i++) starts.push(buf.readInt32LE(c + 44 + i * 4));
    const ptBase = c + 44 + nParts * 4;
    const parts: number[][][] = starts.map((s, i) => {
      const e = i + 1 < nParts ? starts[i + 1] : nPts;
      const out: number[][] = []; for (let k = s; k < e; k++) out.push([buf.readDoubleLE(ptBase + k * 16), buf.readDoubleLE(ptBase + k * 16 + 8)]);
      return out;
    });
    if (t === 3) { geoms.push(parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts }); continue; }
    // polygon: group holes into the outer ring that contains them
    const outers: number[][][][] = [], holes: number[][][] = [];
    for (const ring of parts) {
      if (ring.length < 4) continue;
      if (signedArea(ring) >= 0) outers.push([ring.slice().reverse()]); else holes.push(ring.slice().reverse());
    }
    if (!outers.length && holes.length) for (const h of holes.splice(0)) outers.push([h.slice().reverse()]); // badly wound file: treat all as outers
    for (const h of holes) {
      const home = outers.find((o) => inRing(h[0], o[0]));
      if (home) home.push(h); else outers.push([h.slice().reverse()]);
    }
    geoms.push(outers.length === 1 ? { type: 'Polygon', coordinates: outers[0] } : { type: 'MultiPolygon', coordinates: outers });
  }
  return geoms;
}

export function readDbf(buf: Buffer, encoding: 'utf8' | 'latin1' = 'latin1'): Record<string, any>[] {
  if (buf.length < 32) throw new RangeError('not a .dbf file');
  const n = buf.readUInt32LE(4), headerLen = buf.readUInt16LE(8), recLen = buf.readUInt16LE(10);
  const fields: { name: string; type: string; len: number; off: number }[] = [];
  let off = 1;
  for (let p = 32; p + 32 <= headerLen && buf[p] !== 0x0d; p += 32) {
    const name = buf.slice(p, p + 11).toString('latin1').replace(/\0.*$/, '').trim();
    const type = String.fromCharCode(buf[p + 11]);
    const len = buf[p + 16];
    fields.push({ name, type, len, off });
    off += len;
  }
  const rows: Record<string, any>[] = [];
  for (let i = 0; i < n; i++) {
    const r = headerLen + i * recLen;
    if (r + recLen > buf.length) break;
    if (buf[r] === 0x2a) { rows.push({}); continue; } // deleted record keeps its index
    const row: Record<string, any> = {};
    for (const f of fields) {
      const raw = buf.slice(r + f.off, r + f.off + f.len).toString(encoding).replace(/\0/g, '').trim();
      if (raw === '') { row[f.name] = null; continue; }
      if (f.type === 'N' || f.type === 'F') row[f.name] = isFinite(Number(raw)) ? Number(raw) : null;
      else if (f.type === 'L') row[f.name] = /^[YyTt]$/.test(raw) ? true : /^[NnFf]$/.test(raw) ? false : null;
      else if (f.type === 'D' && /^\d{8}$/.test(raw)) row[f.name] = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
      else row[f.name] = raw;
    }
    rows.push(row);
  }
  return rows;
}

/** Build a FeatureCollection from shapefile parts (raw CRS coordinates; reproject afterwards). */
export function shapefileToGeoJSON(shp: Buffer, dbf?: Buffer, cpg?: string) {
  const geoms = readShp(shp);
  const enc = cpg && /utf-?8|65001/i.test(cpg) ? 'utf8' : 'latin1';
  const attrs = dbf ? readDbf(dbf, enc) : [];
  const features = geoms.map((g, i) => (g ? { type: 'Feature', geometry: g, properties: attrs[i] || {} } : null)).filter(Boolean);
  const nameKey = attrs.length ? Object.keys(attrs[0]).find((k) => /^name$/i.test(k)) : undefined;
  if (nameKey) for (const f of features as any[]) if (f.properties[nameKey] != null) f.properties.name = String(f.properties[nameKey]);
  return { type: 'FeatureCollection', features, skipped_null_shapes: geoms.length - features.length };
}
