/**
 * Raster helpers: GeoTIFF -> terrain grid (for slope analysis and 3D) and GeoTIFF ->
 * PNG map overlay. The overlay is resampled (nearest neighbour) onto a Web Mercator
 * aligned grid, because Leaflet stretches overlay images linearly in EPSG:3857; this
 * keeps projected (e.g. UTM) rasters exactly in place instead of slightly rotated.
 */
import { Crs, crsFromCode, fromWgs84, toWgs84 } from './crs';
import { Raster } from './geotiff';
import { encodePng } from './png';
import { Grid } from './terrain';

const NODATA = -3.4e38;

export function rasterCrs(r: Raster, override?: string): Crs {
  if (override) return crsFromCode(override);
  if (!r.geo) throw new RangeError('the TIFF has no georeferencing (not a GeoTIFF)');
  if (r.geo.epsg == null) throw new RangeError('the GeoTIFF does not state its CRS; give it explicitly (e.g. EPSG:32636)');
  return crsFromCode(r.geo.epsg);
}

/** Band 0 as an elevation grid plus the cell size in metres (geographic rasters are converted at the centre latitude). */
export function rasterToGrid(r: Raster, crs: Crs): { grid: Grid; cellsize_m: number; warnings: string[] } {
  if (!r.geo) throw new RangeError('the TIFF has no georeferencing (not a GeoTIFF)');
  const warnings: string[] = [];
  const { sx, sy } = r.geo;
  if (Math.abs(sx - sy) / sx > 0.01) warnings.push(`pixels are not square (${sx} × ${sy}); slope uses the mean size`);
  const z = new Float64Array(r.width * r.height);
  const nd = r.nodata;
  r.bands[0].forEach((v, i) => { z[i] = !isFinite(v) || (nd != null && v === nd) ? NODATA : v; });
  let cellM = (sx + sy) / 2;
  if (crs.kind === 'geographic') {
    const lat = r.geo.originY - (r.height * sy) / 2;
    cellM = ((sx * Math.cos((lat * Math.PI) / 180) + sy) / 2) * 111320;
    warnings.push(`geographic raster: cell size taken as ${cellM.toFixed(2)} m at latitude ${lat.toFixed(3)}`);
  }
  const grid: Grid = { ncols: r.width, nrows: r.height, xll: r.geo.originX, yll: r.geo.originY - r.height * sy, cellsize: (sx + sy) / 2, nodata: NODATA, z };
  return { grid, cellsize_m: cellM, warnings };
}

/** WGS 84 bounds of the raster footprint (corners and edge midpoints). */
export function rasterBounds(r: Raster, crs: Crs) {
  const g = r.geo!;
  const xs = [0, 0.5, 1].map((t) => g.originX + t * r.width * g.sx), ys = [0, 0.5, 1].map((t) => g.originY - t * r.height * g.sy);
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const x of xs) for (const y of ys) {
    const [lon, lat] = toWgs84(x, y, crs);
    w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat);
  }
  if (!(isFinite(w) && isFinite(s) && w >= -180 && e <= 180 && s >= -85.06 && n <= 85.06)) throw new RangeError('raster footprint is outside the valid map area; check its CRS');
  return { west: w, south: s, east: e, north: n };
}

function percentile(sorted: Float64Array | number[], p: number) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))] : 0; }

/** Elevation ramp: green lowlands -> yellow -> brown -> white peaks. */
const RAMP: [number, number, number, number][] = [[0, 56, 142, 60], [0.35, 205, 220, 57], [0.65, 161, 136, 127], [0.85, 121, 85, 72], [1, 245, 245, 245]];
function ramp(t: number) {
  for (let i = 1; i < RAMP.length; i++) if (t <= RAMP[i][0]) {
    const [t0, ...a] = RAMP[i - 1], [t1, ...b] = RAMP[i], f = (t - t0) / (t1 - t0 || 1);
    return a.map((v, k) => Math.round(v + (b[k] - v) * f));
  }
  return RAMP[RAMP.length - 1].slice(1);
}

/**
 * Render to a PNG aligned with Web Mercator. Single-band rasters get a colour ramp
 * (2-98 % stretch) with hillshade; 3-4 band rasters are shown as RGB(A).
 */
export function renderRaster(r: Raster, crs: Crs, maxSide = 1536) {
  const b = rasterBounds(r, crs);
  const merc = crsFromCode(3857);
  const [mx0, my0] = fromWgs84(b.west, b.south, merc), [mx1, my1] = fromWgs84(b.east, b.north, merc);
  const aspect = (mx1 - mx0) / (my1 - my0);
  const W = Math.max(1, Math.round(aspect >= 1 ? Math.min(maxSide, r.width * 1.2) : Math.min(maxSide, r.height * 1.2) * aspect));
  const H = Math.max(1, Math.round(W / aspect));
  const g = r.geo!;
  const kind = r.bands.length >= 3 ? 'image' : 'dem';
  const nd = r.nodata;
  const valid = (v: number) => isFinite(v) && !(nd != null && v === nd);

  // per-band stretch
  const stretch = r.bands.slice(0, kind === 'image' ? 3 : 1).map((band) => {
    if (r.bits === 8 && kind === 'image') return [0, 255];
    const step = Math.max(1, Math.floor(band.length / 200000));
    const sample: number[] = [];
    for (let i = 0; i < band.length; i += step) if (valid(band[i])) sample.push(band[i]);
    sample.sort((p, q) => p - q);
    const lo = percentile(sample, 0.02), hi = percentile(sample, 0.98);
    return [lo, hi > lo ? hi : lo + 1];
  });

  // hillshade on the source grid (azimuth 315°, altitude 45°)
  let shade: Float32Array | null = null;
  if (kind === 'dem') {
    const band = r.bands[0];
    let cx = g.sx, cy = g.sy;
    if (crs.kind === 'geographic') { const lat = (b.north + b.south) / 2; cx *= 111320 * Math.cos((lat * Math.PI) / 180); cy *= 111320; }
    shade = new Float32Array(band.length).fill(1);
    const az = (315 * Math.PI) / 180, alt = (45 * Math.PI) / 180;
    for (let y = 1; y < r.height - 1; y++) for (let x = 1; x < r.width - 1; x++) {
      const at = (dx: number, dy: number) => band[(y + dy) * r.width + x + dx];
      const v = [at(-1, -1), at(0, -1), at(1, -1), at(-1, 0), at(1, 0), at(-1, 1), at(0, 1), at(1, 1)];
      if (!v.every(valid)) continue;
      const dzdx = ((v[2] + 2 * v[4] + v[7]) - (v[0] + 2 * v[3] + v[5])) / (8 * cx);
      const dzdy = ((v[5] + 2 * v[6] + v[7]) - (v[0] + 2 * v[1] + v[2])) / (8 * cy);
      const slope = Math.atan(Math.hypot(dzdx, dzdy));
      const aspect2 = Math.atan2(dzdy, -dzdx);
      const hs = Math.cos(alt) * Math.cos(slope) + Math.sin(alt) * Math.sin(slope) * Math.cos(az - Math.PI / 2 - aspect2);
      shade[y * r.width + x] = 0.55 + 0.45 * Math.max(0, hs);
    }
  }

  const rgba = new Uint8Array(W * H * 4);
  for (let py = 0; py < H; py++) {
    const my = my1 - ((py + 0.5) / H) * (my1 - my0);
    for (let px = 0; px < W; px++) {
      const mx = mx0 + ((px + 0.5) / W) * (mx1 - mx0);
      const [lon, lat] = toWgs84(mx, my, merc);
      const [x, y] = fromWgs84(lon, lat, crs);
      const col = Math.floor((x - g.originX) / g.sx), row = Math.floor((g.originY - y) / g.sy);
      if (col < 0 || row < 0 || col >= r.width || row >= r.height) continue;
      const i = row * r.width + col, o = (py * W + px) * 4;
      if (kind === 'dem') {
        const v = r.bands[0][i];
        if (!valid(v)) continue;
        const [lo, hi] = stretch[0];
        const [cr, cg, cb] = ramp(Math.max(0, Math.min(1, (v - lo) / (hi - lo))));
        const s = shade ? shade[i] : 1;
        rgba[o] = cr * s; rgba[o + 1] = cg * s; rgba[o + 2] = cb * s; rgba[o + 3] = 255;
      } else {
        if ([0, 1, 2].every((k) => !valid(r.bands[k][i]))) continue;
        for (let k = 0; k < 3; k++) { const [lo, hi] = stretch[k]; rgba[o + k] = Math.max(0, Math.min(255, Math.round(((r.bands[k][i] - lo) / (hi - lo)) * 255))); }
        rgba[o + 3] = r.bands.length >= 4 ? Math.max(0, Math.min(255, r.bands[3] ? r.bands[3][i] : 255)) : 255;
      }
    }
  }
  return { png: encodePng(W, H, rgba), width: W, height: H, bounds: b, kind, stretch: kind === 'dem' ? { min: stretch[0][0], max: stretch[0][1] } : null };
}
