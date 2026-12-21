import * as zlib from 'zlib';
import { analyzeNetwork, christiansenF, hwHeadLoss, IrrigationNetwork } from '../../shared/network';
import { crsFromCode, crsFromWkt, fromWgs84, reprojectGeoJSON, toWgs84 } from '../src/lib/crs';
import { checkReading, limitsFor } from '../src/lib/environment';
import { readGeoTiff } from '../src/lib/geotiff';
import { encodePng } from '../src/lib/png';
import { rasterCrs, rasterToGrid, renderRaster } from '../src/lib/raster';
import { readDbf, readShp, shapefileToGeoJSON } from '../src/lib/shapefile';
import { terrainStats } from '../src/lib/terrain';
import { unzip } from '../src/lib/unzip';
import { zip } from '../src/lib/xlsx';

describe('CRS', () => {
  test('UTM reference values (WGS 84)', () => {
    const z31 = crsFromCode('EPSG:32631');
    const [e0, n0] = fromWgs84(3, 0, z31);
    expect(e0).toBeCloseTo(500000, 3);
    expect(n0).toBeCloseTo(0, 3);
    // zone edge on the equator: classic value 166 021.443 m
    expect(fromWgs84(0, 0, z31)[0]).toBeCloseTo(166021.443, 2);
    // central meridian at 60°N: 0.9996 × meridian arc 6 654 072.82 m
    expect(fromWgs84(3, 60, z31)[1]).toBeCloseTo(6651411.19, 1);
  });
  test('UTM and Web Mercator round trips', () => {
    for (const [code, lon, lat] of [['EPSG:32736', 36.8, -1.3], ['EPSG:32617', -79.4, 43.6], ['EPSG:3857', 151.2, -33.9]] as [string, number, number][]) {
      const c = crsFromCode(code);
      const [x, y] = fromWgs84(lon, lat, c);
      const [lo, la] = toWgs84(x, y, c);
      expect(lo).toBeCloseTo(lon, 8);
      expect(la).toBeCloseTo(lat, 8);
    }
    const [mx] = fromWgs84(180, 0, crsFromCode(3857));
    expect(mx).toBeCloseTo(20037508.34, 1);
  });
  test('WKT detection and unsupported datums', () => {
    expect(crsFromWkt('PROJCS["WGS_1984_UTM_Zone_36S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]]').code).toBe('EPSG:32736');
    expect(crsFromWkt('PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84"]]').code).toBe('EPSG:3857');
    expect(crsFromWkt('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]').code).toBe('EPSG:4326');
    const nad = crsFromWkt('PROJCS["NAD_1983_UTM_Zone_17N",GEOGCS["GCS_North_American_1983"]]');
    expect(nad.code).toBe('EPSG:26917');
    expect(nad.note).toMatch(/treated as WGS 84/);
    expect(() => crsFromWkt('PROJCS["Arc_1960_UTM_Zone_37S",GEOGCS["GCS_Arc_1960"]]')).toThrow(/datum shift/);
    expect(() => crsFromCode('EPSG:27700')).toThrow(/not supported/);
  });
  test('GeoJSON reprojection keeps structure', () => {
    const c = crsFromCode(32636);
    const [x, y] = fromWgs84(33, 0.5, c);
    const back = reprojectGeoJSON({ type: 'Polygon', coordinates: [[[x, y], [x + 100, y], [x, y + 100], [x, y]]] }, (a, b) => toWgs84(a, b, c));
    expect(back.coordinates[0][0][0]).toBeCloseTo(33, 8);
    expect(back.coordinates[0][0][1]).toBeCloseTo(0.5, 8);
    expect(back.coordinates[0].length).toBe(4);
  });
});

// ---------------------------------------------------------------- shapefile + zip
function shpPolygon(rings: number[][][]): { shp: Buffer; shx: null } {
  const pts = rings.flat();
  const content = Buffer.alloc(44 + rings.length * 4 + pts.length * 16);
  content.writeInt32LE(5, 0);
  content.writeInt32LE(rings.length, 36); content.writeInt32LE(pts.length, 40);
  let k = 0;
  rings.forEach((r, i) => { content.writeInt32LE(k, 44 + i * 4); k += r.length; });
  pts.forEach(([x, y], i) => { content.writeDoubleLE(x, 44 + rings.length * 4 + i * 16); content.writeDoubleLE(y, 52 + rings.length * 4 + i * 16); });
  const rec = Buffer.alloc(8); rec.writeInt32BE(1, 0); rec.writeInt32BE(content.length / 2, 4);
  const head = Buffer.alloc(100); head.writeInt32BE(9994, 0); head.writeInt32LE(1000, 28); head.writeInt32LE(5, 32);
  const shp = Buffer.concat([head, rec, content]);
  shp.writeInt32BE(shp.length / 2, 24);
  return { shp, shx: null };
}
function dbf(rows: { NAME: string; AREA: number }[]) {
  const fields = [['NAME', 'C', 20], ['AREA', 'N', 10]] as [string, string, number][];
  const headLen = 32 + fields.length * 32 + 1, recLen = 1 + 30;
  const b = Buffer.alloc(headLen + rows.length * recLen + 1, 0x20);
  b.fill(0, 0, headLen);
  b[0] = 3; b.writeUInt32LE(rows.length, 4); b.writeUInt16LE(headLen, 8); b.writeUInt16LE(recLen, 10);
  fields.forEach(([n, t, l], i) => { b.write(n, 32 + i * 32, 'latin1'); b[32 + i * 32 + 11] = t.charCodeAt(0); b[32 + i * 32 + 16] = l; });
  b[headLen - 1] = 0x0d;
  rows.forEach((r, i) => { const o = headLen + i * recLen; b[o] = 0x20; b.write(r.NAME.padEnd(20), o + 1, 'latin1'); b.write(String(r.AREA).padStart(10), o + 21, 'latin1'); });
  b[b.length - 1] = 0x1a;
  return b;
}

describe('shapefile and ZIP', () => {
  // clockwise outer ring with a counter-clockwise hole (shapefile convention)
  const outer = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]];
  const hole = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]];
  test('polygon with hole becomes RFC 7946 winding', () => {
    const [g] = readShp(shpPolygon([outer, hole]).shp);
    expect(g.type).toBe('Polygon');
    expect(g.coordinates.length).toBe(2);
    const area = (r: number[][]) => r.slice(1).reduce((s, p, i) => s + (r[i][0] * p[1] - p[0] * r[i][1]), 0) / 2;
    expect(area(g.coordinates[0])).toBeCloseTo(100, 6); // outer counter-clockwise (positive)
    expect(area(g.coordinates[1])).toBeCloseTo(-4, 6);  // hole clockwise
  });
  test('dbf attributes and zipped shapefile', () => {
    expect(readDbf(dbf([{ NAME: 'Block A', AREA: 12.5 }]))).toEqual([{ NAME: 'Block A', AREA: 12.5 }]);
    const archive = zip([{ name: 'fields/blocks.shp', data: shpPolygon([outer]).shp }, { name: 'fields/blocks.dbf', data: dbf([{ NAME: 'Block A', AREA: 100 }]) },
      { name: 'fields/blocks.prj', data: Buffer.from('PROJCS["WGS_1984_UTM_Zone_36N"]') }]);
    const entries = unzip(archive);
    expect(entries.map((e) => e.name).sort()).toEqual(['fields/blocks.dbf', 'fields/blocks.prj', 'fields/blocks.shp']);
    const fc: any = shapefileToGeoJSON(entries.find((e) => e.name.endsWith('.shp'))!.data, entries.find((e) => e.name.endsWith('.dbf'))!.data);
    expect(fc.features[0].properties.name).toBe('Block A');
  });
  test('zip bomb is stopped by the real output size', () => {
    const big = zlib.deflateRawSync(Buffer.alloc(5_000_000));
    // hand-made archive whose headers claim 10 bytes
    const name = Buffer.from('a.kml');
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(big.length, 18); local.writeUInt32LE(10, 22); local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(big.length, 20); cd.writeUInt32LE(10, 24); cd.writeUInt16LE(name.length, 28);
    const body = Buffer.concat([local, name, big]);
    const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(body.length, 16);
    expect(() => unzip(Buffer.concat([body, cd, name, eocd]), { maxEntry: 1000 })).toThrow(/size|limit/);
  });
});

// ---------------------------------------------------------------- GeoTIFF
function lzwEncode(data: Uint8Array): Buffer {
  const out: number[] = []; let acc = 0, nbits = 0, width = 9;
  const put = (code: number) => { acc = (acc << width) | code; nbits += width; while (nbits >= 8) { out.push((acc >> (nbits - 8)) & 0xff); nbits -= 8; } acc &= (1 << nbits) - 1; };
  let dict = new Map<string, number>(); let next = 258;
  const reset = () => { dict = new Map(); for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i); next = 258; width = 9; };
  reset(); put(256);
  let w = '';
  for (const b of data) {
    const wc = w + String.fromCharCode(b);
    if (dict.has(wc)) { w = wc; continue; }
    put(dict.get(w)!);
    dict.set(wc, next++);
    if (next + 1 > (1 << width) && width < 12) width++; // mirror of the decoder's early change
    if (next >= 4094) { put(256); reset(); }
    w = String.fromCharCode(b);
  }
  if (w) put(dict.get(w)!);
  put(257);
  if (nbits) out.push((acc << (8 - nbits)) & 0xff);
  return Buffer.from(out);
}

/** Little-endian single-strip GeoTIFF writer for tests. */
function tiff(width: number, height: number, values: number[], opts: { bits: 16 | 32; format: 1 | 2 | 3; comp: 1 | 5 | 8; pred?: 1 | 2; epsg: number; origin: [number, number]; px: number; nodata?: string }) {
  const bps = opts.bits / 8;
  let raw = Buffer.alloc(width * height * bps);
  values.forEach((v, i) => {
    if (opts.format === 3) raw.writeFloatLE(v, i * 4);
    else if (opts.bits === 16) (opts.format === 2 ? raw.writeInt16LE(v, i * 2) : raw.writeUInt16LE(v, i * 2));
    else (opts.format === 2 ? raw.writeInt32LE(v, i * 4) : raw.writeUInt32LE(v, i * 4));
  });
  if (opts.pred === 2) {
    const diff = Buffer.from(raw);
    for (let y = 0; y < height; y++) for (let x = width - 1; x >= 1; x--) {
      const p = (y * width + x) * 2, q = p - 2;
      diff.writeUInt16LE((raw.readUInt16LE(p) - raw.readUInt16LE(q)) & 0xffff, p);
    }
    raw = diff;
  }
  const data = opts.comp === 8 ? zlib.deflateSync(raw) : opts.comp === 5 ? lzwEncode(raw) : raw;
  const entries: [number, number, number[] | Buffer][] = [
    [256, 3, [width]], [257, 3, [height]], [258, 3, [opts.bits]], [259, 3, [opts.comp]], [262, 3, [1]], [273, 4, [0]], [277, 3, [1]],
    [278, 3, [height]], [279, 4, [data.length]], [317, 3, [opts.pred || 1]], [339, 3, [opts.format]],
    [33550, 12, [opts.px, opts.px, 0]], [33922, 12, [0, 0, 0, opts.origin[0], opts.origin[1], 0]],
    [34735, 3, [1, 1, 0, 2, 1024, 0, 1, opts.epsg === 4326 ? 2 : 1, opts.epsg === 4326 ? 2048 : 3072, 0, 1, opts.epsg]],
  ];
  if (opts.nodata) entries.push([42113, 2, Buffer.from(opts.nodata + '\0', 'latin1')]);
  entries.sort((a, b) => a[0] - b[0]);
  const SZ: Record<number, number> = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const ifdOff = 8, ifdLen = 2 + entries.length * 12 + 4;
  let extra = ifdOff + ifdLen;
  const extras: Buffer[] = [];
  const ifd = Buffer.alloc(ifdLen); ifd.writeUInt16LE(entries.length, 0);
  const dataOffset = () => extra;
  entries.forEach(([tag, type, vals], i) => {
    const e = 2 + i * 12; const count = Buffer.isBuffer(vals) ? vals.length : vals.length;
    ifd.writeUInt16LE(tag, e); ifd.writeUInt16LE(type, e + 2); ifd.writeUInt32LE(count, e + 4);
    const bytes = Buffer.alloc(count * SZ[type]);
    if (Buffer.isBuffer(vals)) vals.copy(bytes); else vals.forEach((v, k) => (type === 3 ? bytes.writeUInt16LE(v, k * 2) : type === 4 ? bytes.writeUInt32LE(v, k * 4) : bytes.writeDoubleLE(v, k * 8)));
    if (bytes.length <= 4) bytes.copy(ifd, e + 8); else { ifd.writeUInt32LE(dataOffset(), e + 8); extras.push(bytes); extra += bytes.length; }
  });
  const stripOff = extra;
  const idx = entries.findIndex(([t]) => t === 273);
  ifd.writeUInt32LE(stripOff, 2 + idx * 12 + 8);
  const head = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  return Buffer.concat([head, ifd, ...extras, data]);
}

describe('GeoTIFF', () => {
  // 6 x 5 plane rising 1 m per 10 m to the east, UTM 36S
  const W = 6, H = 5;
  const plane = Array.from({ length: W * H }, (_, i) => 1000 + (i % W));
  const [ox, oy] = fromWgs84(33, -1, crsFromCode(32736));
  for (const [label, opts] of [
    ['float32 uncompressed', { bits: 32, format: 3, comp: 1 }], ['int16 deflate', { bits: 16, format: 2, comp: 8 }],
    ['uint16 LZW + predictor 2', { bits: 16, format: 1, comp: 5, pred: 2 }],
  ] as [string, any][]) {
    test(`reads ${label} and its georeferencing`, () => {
      const r = readGeoTiff(tiff(W, H, plane, { ...opts, epsg: 32736, origin: [ox, oy], px: 10 }));
      expect(Array.from(r.bands[0])).toEqual(plane);
      expect(r.geo!.epsg).toBe(32736);
      expect(r.geo!.originX).toBeCloseTo(ox, 6);
      const { grid, cellsize_m } = rasterToGrid(r, rasterCrs(r));
      expect(cellsize_m).toBe(10);
      expect(terrainStats(grid, cellsize_m).mean_slope_pct).toBeCloseTo(10, 6);
    });
  }
  test('LZW codec handles long repetitive data (code-width changes, table reset)', () => {
    const vals = Array.from({ length: 200 * 150 }, (_, i) => (i * 7919) % 50 + Math.floor(i / 400));
    const r = readGeoTiff(tiff(200, 150, vals, { bits: 16, format: 1, comp: 5, epsg: 32736, origin: [ox, oy], px: 5 }));
    expect(Array.from(r.bands[0])).toEqual(vals);
  });
  test('nodata and the rendered overlay', () => {
    const vals = plane.map((v, i) => (i === 0 ? -9999 : v));
    const r = readGeoTiff(tiff(W, H, vals, { bits: 32, format: 3, comp: 1, epsg: 32736, origin: [ox, oy], px: 10, nodata: '-9999' }));
    expect(r.nodata).toBe(-9999);
    const img = renderRaster(r, rasterCrs(r));
    expect(img.png.slice(1, 4).toString()).toBe('PNG');
    expect(img.bounds.west).toBeCloseTo(33, 3);
    expect(img.bounds.north).toBeCloseTo(-1, 3);
    expect(img.kind).toBe('dem');
  });
  test('rejects TIFF without georeferencing CRS unless one is given', () => {
    const r = readGeoTiff(tiff(W, H, plane, { bits: 32, format: 3, comp: 1, epsg: 32767, origin: [ox, oy], px: 10 }));
    expect(() => rasterCrs(r)).toThrow(/does not state its CRS/);
    expect(rasterCrs(r, 'EPSG:32736').code).toBe('EPSG:32736');
  });
});

describe('PNG', () => {
  test('valid signature, IHDR and data size', () => {
    const png = encodePng(3, 2, new Uint8Array(24).fill(200));
    expect(png.readUInt32BE(16)).toBe(3);
    expect(png.readUInt32BE(20)).toBe(2);
    const idatLen = png.readUInt32BE(33);
    expect(zlib.inflateSync(png.slice(41, 41 + idatLen)).length).toBe((3 * 4 + 1) * 2);
  });
});

describe('irrigation network hydraulics', () => {
  const base = (): IrrigationNetwork => ({
    nodes: [{ id: 'S', kind: 'source', x: 0, y: 0 }, { id: 'O', kind: 'outlet', x: 100, y: 0, flow_l_h: 10000, min_pressure_bar: 1 }],
    pipes: [{ id: 'P1', from: 'S', to: 'O', role: 'main', inner_diameter_mm: 50, c: 140 }],
  });
  test('single pipe: friction, minor loss, pump head and power by hand', () => {
    const a = analyzeNetwork(base());
    const Q = 10 / 3600;
    const hf = 10.67 * 100 * Math.pow(Q, 1.852) / (Math.pow(140, 1.852) * Math.pow(0.05, 4.87));
    expect(a.pipes[0].friction_loss_m).toBeCloseTo(hf, 3);
    expect(a.pipes[0].velocity_m_s).toBeCloseTo(Q / (Math.PI * 0.025 * 0.025), 3);
    const H = 10.197 + hf * 1.1;
    expect(a.summary.pump.required_head_m).toBeCloseTo(H, 2);
    expect(a.summary.pump.hydraulic_power_kw).toBeCloseTo(9.81 * Q * H, 3);
    expect(a.valid).toBe(true);
  });
  test('elevation, supply head shortfall and velocity warning', () => {
    const n = base();
    n.nodes[0].supply_head_m = 15;
    n.nodes[1].z = 10; // outlet 10 m above the source
    n.pipes[0].inner_diameter_mm = 25;
    const a = analyzeNetwork(n);
    expect(a.valid).toBe(false);
    expect(a.issues.some((i) => /velocity/.test(i.message) && /use at least/.test(i.message))).toBe(true);
    expect(a.issues.some((i) => /booster pump/.test(i.message))).toBe(true);
  });
  test('lateral with uniform outlets uses Christiansen F', () => {
    const n: IrrigationNetwork = { nodes: [{ id: 'S', kind: 'source', x: 0, y: 0 }, { id: 'E', kind: 'junction', x: 50, y: 0 }],
      pipes: [{ id: 'L', from: 'S', to: 'E', role: 'lateral', inner_diameter_mm: 13.6, outlets: 100, outlet_flow_l_h: 2 }], minor_loss_pct: 0 };
    const a = analyzeNetwork(n);
    expect(a.pipes[0].friction_loss_m).toBeCloseTo(hwHeadLoss(50, 200 / 3.6e6, 0.0136, 140) * christiansenF(100), 3);
    expect(a.summary.total_flow_m3_h).toBeCloseTo(0.2, 6);
  });
  test('loops and missing source are rejected', () => {
    const n = base();
    n.nodes.push({ id: 'J', kind: 'junction', x: 50, y: 50 });
    n.pipes.push({ id: 'P2', from: 'S', to: 'J', role: 'main', inner_diameter_mm: 50 }, { id: 'P3', from: 'J', to: 'O', role: 'main', inner_diameter_mm: 50 });
    expect(analyzeNetwork(n).issues[0].message).toMatch(/loop/);
    expect(analyzeNetwork({ nodes: [], pipes: [] }).issues[0].message).toMatch(/exactly one source/);
  });
  test('pressure variation between outlets is flagged above 20 %', () => {
    const n: IrrigationNetwork = { nodes: [{ id: 'S', kind: 'source', x: 0, y: 0, supply_head_m: 30 },
      { id: 'A', kind: 'outlet', x: 10, y: 0, flow_l_h: 3000 }, { id: 'B', kind: 'outlet', x: 300, y: 0, flow_l_h: 3000 }],
      pipes: [{ id: 'a', from: 'S', to: 'A', role: 'main', inner_diameter_mm: 40 }, { id: 'b', from: 'A', to: 'B', role: 'sub_main', inner_diameter_mm: 32.6 }] };
    const a = analyzeNetwork(n);
    expect(a.summary.outlet_pressure_variation_pct).toBeGreaterThan(20);
    expect(a.issues.some((i) => /varies by/.test(i.message))).toBe(true);
  });
});

describe('environment records', () => {
  test('aquaponic FAO 589 limits and hydroponic targets', () => {
    expect(checkReading({ ph: 7.6, nitrite_mg_l: 1.5, do_mg_l: 6 }, limitsFor('aquaponic_system', {}).limits)).toEqual(['ph 7.6 above 7', 'nitrite_mg_l 1.5 above 1']);
    expect(checkReading({ ph: 5.8, ec_ms_cm: 3.1 }, limitsFor('hydroponic_system', { target_ph_min: '5.5', target_ph_max: '6.2', target_ec_min: '1.5', target_ec_max: '2.8' }).limits))
      .toEqual(['ec_ms_cm 3.1 above 2.8']);
    expect(limitsFor('environmental_zone', { zone_type: 'humidity', target_min: 60, target_max: 80 }).limits).toEqual({ rh_pct: [60, 80] });
  });
});
