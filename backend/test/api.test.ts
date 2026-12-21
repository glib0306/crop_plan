/**
 * API smoke tests that need no database: routing, authentication gate, error
 * handling and security headers. Full integration tests need MySQL (see docs).
 */
import * as request from 'supertest';
import { createApp, errorHandler } from '../src/app';
import { queryId, validate } from '../src/http';
import { csrfProtection } from '../src/middleware/auth';

const app = createApp();

describe('API', () => {
  test('health is public', async () => {
    const r = await request(app).get('/api/v1/health');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ok');
  });
  test('protected routes need a session', async () => {
    for (const path of ['/api/v1/farms', '/api/v1/crops', '/api/v1/layouts', '/api/v1/dashboard', '/api/v1/ai/models']) {
      const r = await request(app).get(path);
      expect(r.status).toBe(401);
    }
    const p = await request(app).post('/api/v1/crop-allocations/calculate').send({ gross_area: 1, row_spacing: 1, plant_spacing: 1 });
    expect(p.status).toBe(401);
  });
  test('malformed session cookie is ignored without a DB lookup', async () => {
    const r = await request(app).get('/api/v1/farms').set('Cookie', 'clis_sid=not-a-token');
    expect(r.status).toBe(401);
  });
  test('invalid JSON gives 400, unknown route 404, and no x-powered-by', async () => {
    const r = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{bad');
    expect(r.status).toBe(400);
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect((await request(app).get('/nope')).status).toBe(404);
  });
  test('login validates input before touching the database', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ username: 'a' });
    expect(r.status).toBe(400);
    expect(r.body.details).toContain('password is required');
  });
});

describe('input validation', () => {
  test('drops unknown fields (no mass assignment) and checks types', () => {
    const out = validate<any>({ name: ' Farm ', organization_id: 99, area: '12.5' }, { name: { type: 'string', required: true }, area: { type: 'number', min: 0 } });
    expect(out).toEqual({ name: 'Farm', area: 12.5 });
    expect(() => validate({ area: -1 }, { area: { type: 'number', min: 0 } })).toThrow('validation failed');
    expect(() => validate({ d: '2026-13-45' }, { d: { type: 'date' } })).toThrow();
    expect(() => validate({ t: 'x' }, { t: { type: 'string', enum: ['a', 'b'] } })).toThrow();
  });
});

describe('numeric query parameters', () => {
  const req = (q: any) => ({ query: q } as any);
  test('absent or empty gives null, a positive integer passes', () => {
    expect(queryId(req({}), 'farm_id')).toBeNull();
    expect(queryId(req({ farm_id: '' }), 'farm_id')).toBeNull();
    expect(queryId(req({ farm_id: '42' }), 'farm_id')).toBe(42);
  });
  test('anything else is a 400, never NaN in SQL', () => {
    for (const bad of ['None', 'abc', '1.5', '-3', '0', '1;DROP']) {
      expect(() => queryId(req({ layer_id: bad }), 'layer_id')).toThrow('invalid layer_id');
    }
  });
  test('CSRF: writes with a session need its token; signing in again does not', () => {
    const run = (method: string, path: string, token?: string) => {
      const req: any = { method, path, sessionId: 7, csrfToken: 'a'.repeat(32), get: (h: string) => (h.toLowerCase() === 'x-csrf-token' ? token : undefined) };
      let err: any = 'not called';
      csrfProtection(req, {} as any, (e?: any) => { err = e; });
      return err && err.status;
    };
    expect(run('GET', '/farms')).toBeUndefined();
    expect(run('POST', '/farms')).toBe(403);
    expect(run('POST', '/farms', 'b'.repeat(32))).toBe(403);
    expect(run('POST', '/farms', 'a'.repeat(32))).toBeUndefined();
    expect(run('POST', '/auth/logout')).toBe(403);
    expect(run('POST', '/auth/login')).toBeUndefined();
    expect(run('PUT', '/auth/login')).toBe(403);
  });
  test('every stored AI result is filed under an organisation, so it reaches the review queue (SRS 9.5)', () => {
    // orgScope(req) is the READ scope: null ("all organisations") for a super administrator, and a null
    // organisation skips the pending recommendation. Storing must use the write scope, orgScope(req, true).
    const src = require('fs').readFileSync(require('path').join(__dirname, '../src/routes/ai.ts'), 'utf8');
    const calls = src.match(/recordRecommendation\(orgScope\(req[^)]*\)/g) || [];
    expect(calls.length).toBeGreaterThanOrEqual(5);
    for (const c of calls) expect(c).toBe('recordRecommendation(orgScope(req, true)');
    const at = src.indexOf("startJob(orgId, req.user!.id, 'crop_allocation'");
    expect(at).toBeGreaterThan(0);
    const before = src.slice(0, at); // the optimiser job stores its result later with the orgId chosen here
    expect(before.slice(before.lastIndexOf('const orgId ='))).toMatch(/^const orgId = orgScope\(req, true\);/);
  });
});

describe('error handler', () => {
  const run = (err: any) => {
    const out: any = {};
    const res: any = { status: (s: number) => { out.status = s; return res; }, json: (b: any) => { out.body = b; return res; } };
    errorHandler(err, {} as any, res, () => undefined);
    return out;
  };
  test('database constraint errors get a status and a plain message, never a bare 500', () => {
    expect(run({ code: 'ER_DUP_ENTRY', sqlMessage: "Duplicate entry 'x' for key 'uq'" })).toEqual({ status: 409, body: { error: 'a record with the same values already exists' } });
    expect(run({ code: 'ER_ROW_IS_REFERENCED_2' }).status).toBe(409);
    expect(run({ code: 'ER_NO_REFERENCED_ROW_2' }).status).toBe(400);
  });
  test('unknown errors stay 500 without leaking details', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(run(new Error('SELECT secret FROM t'))).toEqual({ status: 500, body: { error: 'internal server error' } });
    spy.mockRestore();
  });
});
