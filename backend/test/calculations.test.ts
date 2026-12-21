/**
 * NFR-009: scientific calculations tested against known reference cases.
 */
import { generatePlantRows, layoutStatistics, overlaps, validateLayout, LayoutDocument } from '../../shared/layout';
import { distance, geometryArea, ringArea, ringSelfIntersects, toLocalMetres, fromLocalMetres, validateGeoJSON } from '../src/lib/geo';
import { evaluatePair, IntercropCrop } from '../src/lib/intercrop';
import { christiansenF, effectiveRainfallMonthly, extraterrestrialRadiation, hazenWilliamsHeadLoss, irrigationRequirement } from '../src/lib/irrigation';
import { RotationCrop, validateRotation } from '../src/lib/rotation';
import { calculateSpacing } from '../src/lib/spacing';
import { toCsv } from '../src/routes/admin';
import { usdaTexture } from '../src/routes/facilities';
import { layoutToSvg } from '../src/routes/layouts';

describe('geodesy (FR-005, 16.3)', () => {
  test('1°x1° cell at the equator = R²·Δλ·sinφ on the authalic sphere (≈12,364 km²)', () => {
    const cell = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
    expect(geometryArea(cell) / 1e6).toBeCloseTo(12363.71, 1);
  });
  test('area does not depend on ring orientation and subtracts holes', () => {
    const cw = [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]] as any;
    const ccw = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]] as any;
    expect(ringArea(cw)).toBeCloseTo(ringArea(ccw), 3);
    const hole = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75], [0.25, 0.25]];
    const withHole = geometryArea({ type: 'Polygon', coordinates: [ccw, hole] });
    expect(withHole / ringArea(ccw)).toBeCloseTo(0.75, 2);
  });
  test('100 m x 100 m field at 45°N is 1 ha within 0.5%', () => {
    const o: [number, number] = [10, 45];
    const pts = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]].map((p) => fromLocalMetres(p as [number, number], o));
    expect(geometryArea({ type: 'Polygon', coordinates: [pts] })).toBeGreaterThan(9950);
    expect(geometryArea({ type: 'Polygon', coordinates: [pts] })).toBeLessThan(10050);
  });
  test('1° of latitude ≈ 111.195 km (haversine, mean radius)', () => {
    expect(distance([0, 0], [0, 1])).toBeCloseTo(111195.08, 0);
  });
  test('local metre projection round-trips', () => {
    const o: [number, number] = [36.8, -1.3];
    const p = fromLocalMetres([250, -120], o);
    const [x, y] = toLocalMetres(p, o);
    expect(x).toBeCloseTo(250, 6);
    expect(y).toBeCloseTo(-120, 6);
  });
  test('validation: unclosed ring, bow-tie and out-of-range coordinates are rejected', () => {
    expect(validateGeoJSON({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }).valid).toBe(false);
    const bow = [[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]] as any;
    expect(ringSelfIntersects(bow)).toBe(true);
    expect(validateGeoJSON({ type: 'Polygon', coordinates: [bow] }).errors[0]).toMatch(/self-intersects/);
    expect(validateGeoJSON({ type: 'Point', coordinates: [200, 0] }).valid).toBe(false);
    expect(validateGeoJSON({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] } }] }).valid).toBe(true);
  });
});

describe('plant spacing and population (FR-010)', () => {
  test('SRS formula: 1 ha at 0.75 m x 0.25 m = 53,333 plants', () => {
    const r = calculateSpacing({ gross_area: 10000, row_spacing: 0.75, plant_spacing: 0.25 });
    expect(r.population_theoretical).toBe(53333);
    expect(r.density_plants_per_ha).toBe(53333);
  });
  test('headlands and borders reduce usable area; discrete count uses whole rows', () => {
    const r = calculateSpacing({ field_length: 100, field_width: 50, row_spacing: 0.75, plant_spacing: 0.25, headland: 5, border: 1 });
    expect(r.usable_area.m2).toBeCloseTo(90 * 48, 6);
    expect(r.rows).toBe(64); // floor(48 / 0.75)
    expect(r.plants_per_row).toBe(360); // floor(90 / 0.25)
    expect(r.population_discrete).toBe(64 * 360);
    expect(r.border_allowance_m2).toBeCloseTo(5000 - 4320, 6);
  });
  test('triangular spacing packs 15.5% more plants than square at the same spacing', () => {
    const sq = calculateSpacing({ gross_area: 10000, row_spacing: 0.3, plant_spacing: 0.3, arrangement: 'square' });
    const tri = calculateSpacing({ gross_area: 10000, row_spacing: 0.3, plant_spacing: 0.3, arrangement: 'triangular' });
    expect(tri.density_plants_per_m2 / sq.density_plants_per_m2).toBeCloseTo(2 / Math.sqrt(3), 3);
  });
  test('beds and paths: utilisation and seed requirement with germination', () => {
    const r = calculateSpacing({ field_length: 50, field_width: 12, row_spacing: 0.3, plant_spacing: 0.25, bed_width: 1.2, path_width: 0.6,
      germination_pct: 80, seed_weight_g_per_1000: 4 });
    // floor((12 + 0.6) / 1.8) = 7 beds of 1.2 m -> 8.4 m planted of 12 m
    expect(r.bed_utilization_pct).toBeCloseTo(70, 6);
    expect(r.rows).toBe(7 * 4);
    expect(r.seeds_required).toBe(Math.ceil((28 * 200) / 0.8));
    expect(r.seed_kg).toBeCloseTo((7000 * 4) / 1e6, 3);
  });
  test('imperial input: 1 acre at 30 in x 6 in rows', () => {
    const r = calculateSpacing({ units: 'imperial', gross_area: 43560, row_spacing: 2.5, plant_spacing: 0.5 });
    expect(r.gross_area.acre).toBeCloseTo(1, 4);
    expect(r.population_theoretical).toBe(Math.floor(43560 / 1.25));
  });
  test('rejects invalid input', () => {
    expect(() => calculateSpacing({ gross_area: 100, row_spacing: 0, plant_spacing: 1 })).toThrow(RangeError);
    expect(() => calculateSpacing({ row_spacing: 1, plant_spacing: 1 } as any)).toThrow(RangeError);
  });
});

describe('irrigation (FR-020)', () => {
  test('FAO-56 Example 8: Ra at 20°S on 3 September = 32.2 MJ m⁻² d⁻¹', () => {
    expect(extraterrestrialRadiation(-20, 246)).toBeCloseTo(32.2, 1);
  });
  test('CROPWAT dependable rain formula', () => {
    expect(effectiveRainfallMonthly(50)).toBeCloseTo(20, 6);
    expect(effectiveRainfallMonthly(100)).toBeCloseTo(56, 6);
    expect(effectiveRainfallMonthly(10)).toBe(0);
  });
  test('Hazen-Williams: 100 mm pipe, 10 L/s, C=130 loses ≈1.90 m per 100 m', () => {
    expect(hazenWilliamsHeadLoss(100, 0.01, 0.1, 130)).toBeCloseTo(1.902, 2);
  });
  test('Christiansen F → 1/(m+1) for many outlets, ≈1 for one', () => {
    expect(christiansenF(1)).toBeCloseTo(1.0, 1);
    expect(christiansenF(1000)).toBeCloseTo(1 / 2.852, 2);
  });
  test('net and gross requirement', () => {
    const r = irrigationRequirement({ area_m2: 10000, method: 'drip', period_days: 30, kc: 1.2, et0_mm_day: 5, rainfall_mm: 0 });
    expect(r.etc_mm).toBeCloseTo(180, 6);
    expect(r.gross_irrigation_mm).toBeCloseTo(200, 6);
    expect(r.gross_volume_m3).toBeCloseTo(2000, 6);
  });
});

describe('rotation rules (FR-011)', () => {
  const c = (code: string, family: string, category: string, gap: number, n_fixer = false): RotationCrop => ({ code, name: code, family, category, n_fixer, family_gap_seasons: gap });
  const TOM = c('TOMATO', 'Solanaceae', 'vegetable', 3), POT = c('POTATO', 'Solanaceae', 'root_tuber', 3);
  const MAI = c('MAIZE', 'Poaceae', 'cereal', 1), BEA = c('BEAN', 'Fabaceae', 'legume', 2, true), CAB = c('CABBAGE', 'Brassicaceae', 'vegetable', 3);
  const seq = (...cs: (RotationCrop | null)[]) => cs.map((crop, i) => ({ sequence_no: i + 1, crop }));

  test('good 4-course rotation is valid', () => {
    const r = validateRotation(seq(TOM, BEA, CAB, MAI));
    expect(r.valid).toBe(true);
    expect(r.findings.filter((f) => f.severity === 'error')).toHaveLength(0);
  });
  test('tomato after potato breaks the Solanaceae gap', () => {
    const r = validateRotation(seq(POT, TOM, BEA, MAI));
    expect(r.valid).toBe(false);
    expect(r.findings.some((f) => f.rule === 'R2')).toBe(true);
  });
  test('cyclic wrap: last season is checked against the first', () => {
    const r = validateRotation(seq(MAI, BEA, MAI));
    expect(r.findings.some((f) => f.rule === 'R1' && f.seasons.join() === '3,1')).toBe(true);
  });
  test('no legume gives a warning', () => {
    expect(validateRotation(seq(MAI, CAB, TOM)).findings.some((f) => f.rule === 'R4')).toBe(true);
  });
  test('continuous monoculture', () => {
    expect(validateRotation(seq(MAI)).valid).toBe(false);
  });
});

describe('intercropping (FR-012)', () => {
  const maize: IntercropCrop = { code: 'MAIZE', name: 'Maize', family: 'Poaceae', days: 125, root_depth_m: 1.5, height_m: 2.5, shade_tolerance: 'low', water_need: 'medium', n_fixer: false };
  const bean: IntercropCrop = { code: 'BEAN', name: 'Bean', family: 'Fabaceae', days: 95, root_depth_m: 0.7, height_m: 0.5, shade_tolerance: 'medium', water_need: 'medium', n_fixer: true };
  const tomato: IntercropCrop = { code: 'TOMATO', name: 'Tomato', family: 'Solanaceae', days: 120, root_depth_m: 0.9, height_m: 1.5, shade_tolerance: 'low', water_need: 'high', n_fixer: false };
  const potato: IntercropCrop = { code: 'POTATO', name: 'Potato', family: 'Solanaceae', days: 110, root_depth_m: 0.5, height_m: 0.6, shade_tolerance: 'low', water_need: 'medium', n_fixer: false };
  test('maize-bean scores well; tomato-potato is capped by the antagonism', () => {
    const good = evaluatePair(maize, bean, { score: 70, relationship: 'beneficial' });
    const bad = evaluatePair(tomato, potato, { score: -80, relationship: 'antagonistic' });
    expect(good.overall_score).toBeGreaterThanOrEqual(65);
    expect(bad.overall_score).toBeLessThanOrEqual(40);
    expect(bad.factors.pest_disease.score).toBeLessThan(good.factors.pest_disease.score);
  });
});

describe('layout geometry (FR-006/007)', () => {
  const doc: LayoutDocument = { schema: 'clis.layout/1', units: 'm', field: { width: 20, length: 10 }, objects: [
    { id: 'b1', type: 'bed', x: 1, y: 1, w: 1.2, l: 8, crop_code: 'LETTUCE', row_spacing: 0.3, plant_spacing: 0.25 },
    { id: 'b2', type: 'bed', x: 3, y: 1, w: 1.2, l: 8, crop_code: 'LETTUCE', row_spacing: 0.3, plant_spacing: 0.25 },
  ] };
  test('rows and plant positions stay inside the bed', () => {
    const rows = generatePlantRows(doc.objects[0]);
    expect(rows).toHaveLength(4);
    expect(rows[0].plants).toHaveLength(32);
    for (const r of rows) for (const [x, y] of r.plants) { expect(x).toBeGreaterThan(1); expect(x).toBeLessThan(2.2); expect(y).toBeGreaterThan(1); expect(y).toBeLessThan(9); }
  });
  test('valid layout passes; overlap and out-of-bounds are errors', () => {
    expect(validateLayout(doc).valid).toBe(true);
    const bad = { ...doc, objects: [...doc.objects, { id: 'b3', type: 'bed' as const, x: 1.5, y: 2, w: 1, l: 2, crop_code: 'X' }, { id: 'b4', type: 'bed' as const, x: 19.5, y: 1, w: 1, l: 1, crop_code: 'X' }] };
    const v = validateLayout(bad);
    expect(v.valid).toBe(false);
    expect(v.issues.some((i) => /overlaps/.test(i.message))).toBe(true);
    expect(v.issues.some((i) => /outside/.test(i.message))).toBe(true);
  });
  test('touching objects do not overlap; rotated objects do', () => {
    expect(overlaps({ id: 'a', type: 'bed', x: 0, y: 0, w: 1, l: 1 }, { id: 'b', type: 'bed', x: 1, y: 0, w: 1, l: 1 })).toBe(false);
    expect(overlaps({ id: 'a', type: 'bed', x: 0, y: 0, w: 2, l: 0.2 }, { id: 'b', type: 'bed', x: 0.9, y: -0.5, w: 0.2, l: 2, rotation: 45 })).toBe(true);
  });
  test('statistics and SVG export', () => {
    const s = layoutStatistics(doc);
    expect(s.by_crop.LETTUCE.plants).toBe(2 * 4 * 32);
    expect(s.cropped_area_m2).toBeCloseTo(19.2, 6);
    const svg = layoutToSvg({ ...doc, objects: [{ ...doc.objects[0], label: '<script>' }] });
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).not.toContain('<script>');
  });
});

describe('helpers', () => {
  test('USDA texture triangle', () => {
    expect(usdaTexture(40, 20)).toBe('loam');
    expect(usdaTexture(90, 5)).toBe('sand');
    expect(usdaTexture(20, 50)).toBe('clay');
    expect(usdaTexture(20, 10)).toBe('silt loam');
  });
  test('CSV export escapes and neutralises formula injection', () => {
    const csv = toCsv([{ a: '=SUM(A1)', b: 'x,"y"' }]);
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain('"x,""y"""');
  });
});
