/**
 * Crops, allocations, rotation and AI additions that need no database: authentication gates on the
 * new endpoints, scenario ranking, harvest estimate and model-monitoring accuracy statistics.
 */
import * as request from 'supertest';
import { createApp } from '../src/app';
import { accuracyStats } from '../src/routes/ai';
import { expectedHarvest } from '../src/routes/crops';
import { rankScenarios } from '../src/routes/planning';

const app = createApp();

describe('new crop / allocation / rotation / AI endpoints need a session', () => {
  test.each([
    ['put', '/api/v1/crops/families/1'], ['put', '/api/v1/crops/1/varieties/2'], ['delete', '/api/v1/crops/1/varieties/2'],
    ['post', '/api/v1/crops/1/seasons'], ['put', '/api/v1/crops/1/characteristics'], ['delete', '/api/v1/crops/1/pests/3'],
    ['get', '/api/v1/crop-allocations/history?field_id=1'], ['post', '/api/v1/crop-allocations/compare'],
    ['post', '/api/v1/rotation-plans/compare'], ['put', '/api/v1/rotation-plans/1/status'], ['delete', '/api/v1/rotation-plans/1'],
    ['get', '/api/v1/ai/predictions/1'], ['get', '/api/v1/ai/models/YIELD_RULE/monitoring'], ['post', '/api/v1/ai/recommendations/rec_x/apply'],
  ])('%s %s -> 401', async (method, url) => {
    const r = await (request(app) as any)[method](url).send({});
    expect(r.status).toBe(401);
  });
});

// traits in the shape loadCropTraits returns
const t = (id: number, code: string, family: string, gap: number, nfix = false) => ({
  id, code, common_name: code.toLowerCase(), family, category: 'vegetable', is_nitrogen_fixer: nfix ? 1 : 0, min_rotation_gap_seasons: gap, soil_borne_diseases: [],
});
const TRAITS = [t(1, 'TOMATO', 'Solanaceae', 3), t(2, 'POTATO', 'Solanaceae', 3), t(3, 'BEAN', 'Fabaceae', 2, true), t(4, 'MAIZE', 'Poaceae', 1), t(5, 'CABBAGE', 'Brassicaceae', 3)];

describe('rotation scenario ranking', () => {
  test('a valid diverse rotation ranks above one that repeats a family', () => {
    const out = rankScenarios([
      { name: 'bad', crops: ['TOMATO', 'POTATO', 'MAIZE', 'BEAN'] },
      { name: 'good', crops: ['TOMATO', 'BEAN', 'CABBAGE', 'MAIZE'] },
    ], TRAITS, 1);
    expect(out[0].name).toBe('good');
    expect(out[0].valid).toBe(true);
    expect(out[1].valid).toBe(false);
    expect(out[1].findings.length).toBeGreaterThan(0);
    expect(out[0].names).toEqual(['tomato', 'bean', 'cabbage', 'maize']);
  });
  test('fallow is allowed and unknown crops are rejected', () => {
    const out = rankScenarios([{ crops: ['MAIZE', null, 'BEAN'] }, { crops: ['BEAN', 'MAIZE'] }], TRAITS, 1);
    expect(out.find((s) => s.crops.includes(null))!.names).toContain('Fallow');
    expect(() => rankScenarios([{ crops: ['MAIZE'] }, { crops: ['NOPE'] }], TRAITS, 1)).toThrow(/unknown crops: NOPE/);
  });
});

describe('expected harvest', () => {
  test('adds maturity days in UTC and crosses month and year ends', () => {
    expect(expectedHarvest('2026-11-15', 90, false)).toBe('2027-02-13');
    expect(expectedHarvest('2024-02-01', 29, false)).toBe('2024-03-01'); // leap year
  });
  test('null for perennials and missing inputs', () => {
    expect(expectedHarvest('2026-01-01', 100, true)).toBeNull();
    expect(expectedHarvest(null, 100, false)).toBeNull();
    expect(expectedHarvest('2026-01-01', null, false)).toBeNull();
  });
});

describe('model monitoring accuracy', () => {
  test('MAE, MAPE, bias and interval coverage', () => {
    const s = accuracyStats([
      { predicted: 5, actual: 4, inside: true },
      { predicted: 3, actual: 4, inside: false },
      { predicted: 6, actual: 6, inside: null },
    ])!;
    expect(s.n).toBe(3);
    expect(s.mae_t_ha).toBeCloseTo(2 / 3, 3);
    expect(s.mape_pct).toBeCloseTo((25 + 25 + 0) / 3, 3);
    expect(s.bias_t_ha).toBe(0);
    expect(s.interval_coverage_pct).toBe(50); // only rows with an interval count
  });
  test('no pairs gives null; zero actuals are left out of MAPE', () => {
    expect(accuracyStats([])).toBeNull();
    expect(accuracyStats([{ predicted: 1, actual: 0, inside: null }])!.mape_pct).toBeNull();
  });
});
