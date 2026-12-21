import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { heightAt } from '../../shared/layout';
import { aquaponicSizing } from '../src/lib/aquaponics';
import { deriveObservation, gdd } from '../src/lib/climate';
import { grossMargin, sensitivity } from '../src/lib/economics';
import { geoJSONToKml, kmlToGeoJSON } from '../src/lib/kml';
import { fertilizerQuantities } from '../src/lib/nutrients';
import { orchardLayout } from '../src/lib/orchard';
import { subdividePolygon } from '../src/lib/subdivide';
import { parseAsciiGrid, terrainForLayout, terrainStats } from '../src/lib/terrain';
import { crc32, toXlsx } from '../src/lib/xlsx';

const PRODUCTS = [
  { name: 'Urea', n_pct: 46, p2o5_pct: 0, k2o_pct: 0, price_per_kg: 0.5 },
  { name: 'DAP', n_pct: 18, p2o5_pct: 46, k2o_pct: 0, price_per_kg: 0.7 },
  { name: 'MOP', n_pct: 0, p2o5_pct: 0, k2o_pct: 60, price_per_kg: 0.4 },
];

describe('nutrients', () => {
  test('sequential P, K, then N top-up', () => {
    const r = fertilizerQuantities({ n: 120, p2o5: 60, k2o: 60 }, PRODUCTS, 2);
    const kg = (n: string) => r.lines.find((l) => l.product === n)!.kg_per_ha;
    expect(kg('DAP')).toBeCloseTo(130.43, 1);   // 60 / 0.46
    expect(kg('MOP')).toBeCloseTo(100, 1);      // 60 / 0.60
    expect(kg('Urea')).toBeCloseTo(209.83, 1);  // (120 - 130.43*0.18) / 0.46
    expect(r.lines.find((l) => l.product === 'MOP')!.kg_total).toBeCloseTo(200, 1);
    expect(r.balance_kg_ha.n).toBeCloseTo(0, 1);
  });
});

describe('climate', () => {
  test('GDD with base and cap', () => {
    expect(gdd(12, 28)).toBe(10);
    expect(gdd(5, 9)).toBe(0);
    expect(gdd(20, 40)).toBe(15); // tmax capped at 30
  });
  test('derived observation fills tmean, gdd, ET0, frost; rejects inverted range', () => {
    const r = deriveObservation({ observed_on: '2024-07-01', tmin_c: -1, tmax_c: 21 }, 45) as any;
    expect(r.row.tmean_c).toBe(10);
    expect(r.row.frost).toBe(1);
    expect(r.row.et0_mm).toBeGreaterThan(2);
    expect(r.row.et0_mm).toBeLessThan(8);
    expect(deriveObservation({ observed_on: '2024-07-01', tmin_c: 20, tmax_c: 10 }, 45).errors.length).toBe(1);
  });
});

describe('economics', () => {
  const s = { area_ha: 2, yield_t_ha: 8, price_per_t: 200, costs_per_ha: { seed: 100, fertilizer: 300, labor: 200 } as any };
  test('gross margin and break-even', () => {
    const g = grossMargin(s);
    expect(g.revenue_per_ha).toBe(1600);
    expect(g.cost_per_ha).toBe(600);
    expect(g.gross_margin_total).toBe(2000);
    expect(g.breakeven_yield_t_ha).toBe(3);
    expect(g.breakeven_price_per_t).toBe(75);
  });
  test('sensitivity centre equals base', () => {
    expect(sensitivity(s, 10)[1].by_price_change[1].gross_margin_per_ha).toBe(1000);
  });
  test('incomplete scenarios are rejected with a RangeError, not a crash', () => {
    expect(() => grossMargin({ area_ha: 1, yield_t_ha: 5, price_per_t: 100 } as any)).toThrow(RangeError);
    expect(() => grossMargin({ ...s, area_ha: undefined } as any)).toThrow(/area_ha/);
    expect(() => grossMargin({ ...s, costs_per_ha: { seed: -5 } } as any)).toThrow(/costs_per_ha.seed/);
    expect(() => grossMargin(null as any)).toThrow(RangeError);
  });
});

describe('orchard', () => {
  test('square 5 m spacing = 400 trees/ha', () => {
    const o = orchardLayout({ width: 100, length: 100, row_spacing: 5, tree_spacing: 5, system: 'square' } as any);
    expect(o.density_trees_per_ha).toBe(400);
    expect(o.trees).toBe(21 * 21);
  });
  test('triangular is ~15.5% denser than square', () => {
    const o = orchardLayout({ width: 100, length: 100, row_spacing: 5, tree_spacing: 5, system: 'triangular' } as any);
    expect(o.density_trees_per_ha).toBe(462);
  });
});

describe('aquaponics', () => {
  test('feed-rate ratio sizes grow beds', () => {
    const r = aquaponicSizing({ fish_tank_volume_l: 1000, stocking_kg_m3: 20, feeding_rate_pct: 1, crop_type: 'leafy' } as any);
    expect(r.daily_feed_g).toBe(200);
    expect(r.grow_bed_area_m2.min).toBe(4);  // 200 / 50
    expect(r.grow_bed_area_m2.max).toBe(5);  // 200 / 40
  });
});

describe('terrain', () => {
  // plane rising 1 m per 10 m cell to the east -> 10% slope, aspect west (270)
  const rows = [0, 1, 2, 3].map(() => '100 101 102 103 104').join('\n');
  const asc = `ncols 5\nnrows 4\nxllcorner 0\nyllcorner 0\ncellsize 10\nNODATA_value -9999\n${rows}\n`;
  test('Horn slope on an inclined plane', () => {
    const t = terrainStats(parseAsciiGrid(asc));
    expect(t.mean_slope_pct).toBeCloseTo(10, 5);
    expect(t.mean_aspect_deg).toBeCloseTo(270, 5);
    expect(t.relief_m).toBe(4);
  });
  test('layout terrain and bilinear heightAt', () => {
    const lt = terrainForLayout(parseAsciiGrid(asc));
    expect(lt.base_elevation_m).toBe(100);
    expect(heightAt(lt, 15, 5)).toBeCloseTo(1.5, 6);
    expect(heightAt(lt, 1000, 0)).toBe(4); // clamped
    expect(heightAt(undefined, 3, 3)).toBe(0);
  });
});

describe('kml', () => {
  test('round trip keeps geometry and properties', () => {
    const fc = { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { name: 'Block <A> & B', crop: 'maize' }, geometry: { type: 'Polygon', coordinates: [[[30, -1], [30.001, -1], [30.001, -0.999], [30, -1]]] } },
      { type: 'Feature', properties: { name: 'Well' }, geometry: { type: 'Point', coordinates: [30.0005, -0.9995] } },
    ] };
    const back = kmlToGeoJSON(geoJSONToKml(fc));
    expect(back.features.length).toBe(2);
    expect(back.features[0].properties.name).toBe('Block <A> & B');
    expect(back.features[0].properties.crop).toBe('maize');
    expect(back.features[0].geometry.coordinates[0][1]).toEqual([30.001, -1]);
    expect(back.features[1].geometry).toEqual({ type: 'Point', coordinates: [30.0005, -0.9995] });
  });
  test('rejects entity declarations', () => {
    expect(() => kmlToGeoJSON('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><kml></kml>')).toThrow(/entities/);
  });
});

describe('subdivide', () => {
  test('2 x 2 on a square gives four equal plots', () => {
    const ring: [number, number][] = [[30, 0], [30.001, 0], [30.001, 0.001], [30, 0.001], [30, 0]];
    const r = subdividePolygon(ring, 2, 2, 0, 1);
    expect(r.plots.length).toBe(4);
    const areas = r.plots.map((p) => p.area_m2);
    const sum = areas.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(r.field_area_m2, 0);
    for (const a of areas) expect(Math.abs(a - sum / 4) / (sum / 4)).toBeLessThan(0.001);
  });
});

describe('xlsx', () => {
  test('crc32 known value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
  test('produces a ZIP that Python zipfile reads', () => {
    const buf = toXlsx([{ name: 'Report', rows: [{ crop: 'Maize', area_m2: 1234.5, note: '=cmd()' }] }]);
    const f = path.join(os.tmpdir(), `clis-test-${process.pid}.xlsx`);
    fs.writeFileSync(f, buf);
    try {
      const out = execFileSync('python', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(",".join(sorted(z.namelist()))); print(z.read("xl/worksheets/sheet1.xml").decode())', f]).toString();
      expect(out).toContain('xl/workbook.xml');
      expect(out).toContain('<v>1234.5</v>');
      expect(out).toContain('t="inlineStr"'); // formula-like text stays text
      expect(out).not.toContain('<f>');
    } finally { fs.unlinkSync(f); }
  });
});

describe('field inside farm (distanceOutside)', () => {
  const { distanceOutside } = require('../src/lib/geo');
  // ~1.1 km square farm and an L-shaped farm (notch in the north-east), lon/lat near the equator
  const sq = (x0: number, y0: number, x1: number, y1: number) => ({ type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] });
  const farm = sq(36.8, -1.3, 36.81, -1.29);
  const lFarm = { type: 'Polygon', coordinates: [[[36.8, -1.3], [36.81, -1.3], [36.81, -1.295], [36.805, -1.295], [36.805, -1.29], [36.8, -1.29], [36.8, -1.3]]] };
  test('inside and edge-sharing fields are 0 m outside', () => {
    expect(distanceOutside(sq(36.802, -1.298, 36.805, -1.295), farm)).toBe(0);
    expect(distanceOutside(sq(36.8, -1.3, 36.805, -1.295), farm)).toBeLessThan(0.01);
  });
  test('a field over the edge reports how far it reaches out', () => {
    const d = distanceOutside(sq(36.808, -1.298, 36.81045, -1.295), farm); // 0.00045° ≈ 50 m past the east edge
    expect(d).toBeGreaterThan(45); expect(d).toBeLessThan(55);
  });
  test('an edge crossing the notch of a non-convex farm is caught even with every corner inside', () => {
    // corners in the west arm, the south part and the inner corner; the long edge cuts across the notch
    const across = { type: 'Polygon', coordinates: [[[36.8045, -1.2905], [36.8095, -1.2955], [36.8045, -1.2955], [36.8045, -1.2905]]] };
    expect(distanceOutside(across, lFarm)).toBeGreaterThan(50);
    expect(distanceOutside(sq(36.801, -1.299, 36.804, -1.291), lFarm)).toBe(0); // same arm, fully inside
  });
});
