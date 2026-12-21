/** Rotation (FR-011), intercropping (FR-012) and irrigation (FR-020) planning endpoints. */
import { Request, Router } from 'express';
import { db, one, transaction } from '../db';
import { ah, badRequest, forbidden, idParam, validate } from '../http';
import { evaluatePair, IntercropCrop } from '../lib/intercrop';
import { irrigationRequirement } from '../lib/irrigation';
import { RotationCrop, validateRotation } from '../lib/rotation';
import { audit } from '../middleware/audit';
import { requirePermission, scopeSql } from '../middleware/auth';
import { crudRouter, getScoped } from './crud';

/** Load crops with the traits the rules need, by id or code. */
export async function loadCropTraits(req: Request, keys: (number | string)[]) {
  if (!keys.length) return [];
  const ids = keys.filter((k) => typeof k === 'number' || /^\d+$/.test(String(k))).map(Number);
  const codes = keys.filter((k) => !(typeof k === 'number' || /^\d+$/.test(String(k)))).map(String);
  const org = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  const rows = await db.query<any[]>(
    `SELECT c.id, c.code, c.common_name, c.category, c.growth_duration_days, c.is_nitrogen_fixer,
            f.scientific_name AS family, f.min_rotation_gap_seasons,
            ch.root_depth_m, ch.mature_height_m, ch.shade_tolerance, rq.water_need, rq.light_need
       FROM crops c JOIN crop_families f ON f.id = c.family_id
       LEFT JOIN crop_characteristics ch ON ch.crop_id = c.id LEFT JOIN crop_requirements rq ON rq.crop_id = c.id
      WHERE (c.id IN (?) OR c.code IN (?)) AND (c.organization_id IS NULL OR ? IS NULL OR c.organization_id = ?)`,
    [ids.length ? ids : [0], codes.length ? codes : [''], org, org]);
  const diseases = await db.query<any[]>('SELECT crop_id, disease_name, survival_years FROM crop_diseases WHERE soil_borne = 1 AND crop_id IN (?)',
    [rows.length ? rows.map((r) => r.id) : [0]]);
  return rows.map((r) => ({ ...r, soil_borne_diseases: diseases.filter((d) => d.crop_id === r.id).map((d) => ({ name: d.disease_name, survival_years: Number(d.survival_years || 1) })) }));
}

const toRotationCrop = (c: any): RotationCrop => ({
  code: c.code, name: c.common_name, family: c.family, category: c.category, n_fixer: !!c.is_nitrogen_fixer,
  family_gap_seasons: Number(c.min_rotation_gap_seasons || 0), soil_borne_diseases: c.soil_borne_diseases,
});

// ------------------------------------------------------------------ rotation
export const rotation = Router();

rotation.get('/', requirePermission('rotation.view'), ah(async (req, res) => {
  const s = scopeSql(req, 'p');
  res.json({ data: await db.query(
    `SELECT p.*, fm.name AS farm_name, fl.name AS field_name FROM rotation_plans p JOIN farms fm ON fm.id = p.farm_id
       LEFT JOIN fields fl ON fl.id = p.field_id WHERE ${s.sql} ORDER BY p.id DESC LIMIT 200`, s.params) });
}));

async function planSeasons(planId: number) {
  return db.query<any[]>(
    `SELECT c.id AS cycle_id, c.sequence_no, c.year_no, c.season_name, a.crop_id, cr.code AS crop_code, cr.common_name AS crop_name
       FROM rotation_cycles c LEFT JOIN rotation_assignments a ON a.rotation_cycle_id = c.id LEFT JOIN crops cr ON cr.id = a.crop_id
      WHERE c.rotation_plan_id = ? ORDER BY c.sequence_no`, [planId]);
}

rotation.get('/:id', requirePermission('rotation.view'), ah(async (req, res) => {
  const plan = await getScoped(req, 'rotation_plans', idParam(req), 'rotation plan');
  res.json({ data: { ...plan, seasons: await planSeasons(plan.id) } });
}));

rotation.post('/', requirePermission('rotation.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    farm_id: { type: 'integer', required: true, min: 1 }, field_id: { type: 'integer', min: 1 }, name: { type: 'string', required: true },
    start_year: { type: 'integer', required: true, min: 1900, max: 2200 }, seasons_per_year: { type: 'integer', min: 1, max: 4 },
    seasons: { type: 'array', required: true }, notes: { type: 'string', maxLength: 5000 },
  });
  const farm = await getScoped(req, 'farms', d.farm_id, 'farm');
  if (d.field_id && !(await one(db, 'SELECT id FROM fields WHERE id = ? AND farm_id = ?', [d.field_id, farm.id]))) throw badRequest('field is not part of this farm');
  const seasons: { season_name?: string; crop_id?: number | null }[] = d.seasons;
  if (!seasons.length || seasons.length > 40) throw badRequest('seasons must have 1-40 entries');
  const spy = d.seasons_per_year || 1;
  const cropIds = seasons.map((s) => s.crop_id).filter((x): x is number => !!x);
  const traits = await loadCropTraits(req, cropIds);
  if (new Set(cropIds).size !== traits.length) throw badRequest('one or more crop_id values are unknown');
  const id = await transaction(async (q) => {
    const p = await q.query<any>(`INSERT INTO rotation_plans (organization_id, farm_id, field_id, name, start_year, cycle_years, status, notes, created_by)
                                  VALUES (?,?,?,?,?,?, 'draft', ?, ?)`,
      [farm.organization_id, farm.id, d.field_id, d.name, d.start_year, Math.ceil(seasons.length / spy), d.notes, req.user!.id]);
    for (let i = 0; i < seasons.length; i++) {
      const c = await q.query<any>('INSERT INTO rotation_cycles (rotation_plan_id, sequence_no, year_no, season_name, created_by) VALUES (?,?,?,?,?)',
        [p.insertId, i + 1, Math.floor(i / spy) + 1, String(seasons[i].season_name || `Season ${i + 1}`).slice(0, 64), req.user!.id]);
      if (seasons[i].crop_id) await q.query('INSERT INTO rotation_assignments (rotation_cycle_id, crop_id, field_id, created_by) VALUES (?,?,?,?)', [c.insertId, seasons[i].crop_id, d.field_id, req.user!.id]);
    }
    await audit(req, 'create', 'rotation_plan', p.insertId, { after: d, orgId: farm.organization_id }, q);
    return p.insertId;
  });
  res.status(201).json({ data: { id } });
}));

rotation.post('/:id/validate', requirePermission('rotation.view'), ah(async (req, res) => {
  const plan = await getScoped(req, 'rotation_plans', idParam(req), 'rotation plan');
  const seasons = await planSeasons(plan.id);
  const traits = await loadCropTraits(req, seasons.filter((s) => s.crop_id).map((s) => s.crop_id));
  const byId = new Map(traits.map((t: any) => [t.id, toRotationCrop(t)]));
  const spy = Math.max(1, Math.round(seasons.length / Math.max(1, plan.cycle_years)));
  const result = validateRotation(seasons.map((s) => ({ sequence_no: s.sequence_no, season_name: s.season_name, crop: s.crop_id ? byId.get(s.crop_id) || null : null })), spy);
  if (req.query.save === '1') {
    await db.query("UPDATE rotation_plans SET status = IF(? AND status = 'draft', 'validated', status), updated_at = UTC_TIMESTAMP() WHERE id = ?", [result.valid ? 1 : 0, plan.id]);
    await audit(req, 'validate', 'rotation_plan', plan.id, { after: { valid: result.valid, score: result.score }, orgId: plan.organization_id });
  }
  res.json({ data: result });
}));

/** Approve or archive a plan. Approval needs rotation.approve; approved plans are never edited in place. */
rotation.put('/:id/status', requirePermission('rotation.edit'), ah(async (req, res) => {
  const plan = await getScoped(req, 'rotation_plans', idParam(req), 'rotation plan');
  const d = validate<any>(req.body, { status: { type: 'string', required: true, enum: ['draft', 'approved', 'archived'] } });
  const allowed: Record<string, string[]> = { draft: ['archived'], validated: ['approved', 'draft', 'archived'], approved: ['archived'], archived: [] };
  if ((allowed[plan.status] || []).indexOf(d.status) < 0) throw badRequest(`cannot change a plan from ${plan.status} to ${d.status}${plan.status === 'draft' && d.status === 'approved' ? ' (validate it first)' : ''}`);
  if (d.status === 'approved' && !req.user!.isSuperAdmin && !req.user!.permissions.has('rotation.approve')) throw forbidden('needs rotation.approve');
  await db.query('UPDATE rotation_plans SET status = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [d.status, plan.id]);
  await audit(req, `status_${d.status}`, 'rotation_plan', plan.id, { before: { status: plan.status }, after: d, orgId: plan.organization_id });
  res.json({ data: { id: plan.id, status: d.status } });
}));

rotation.delete('/:id', requirePermission('rotation.delete'), ah(async (req, res) => {
  const plan = await getScoped(req, 'rotation_plans', idParam(req), 'rotation plan');
  if (plan.status === 'approved') throw badRequest('approved plans cannot be deleted; archive them instead');
  await transaction(async (q) => {
    await q.query('DELETE a FROM rotation_assignments a JOIN rotation_cycles c ON c.id = a.rotation_cycle_id WHERE c.rotation_plan_id = ?', [plan.id]);
    await q.query('DELETE FROM rotation_cycles WHERE rotation_plan_id = ?', [plan.id]);
    await q.query('DELETE FROM rotation_plans WHERE id = ?', [plan.id]);
    await audit(req, 'delete', 'rotation_plan', plan.id, { before: plan, orgId: plan.organization_id }, q);
  });
  res.status(204).end();
}));

/** FR-011 alternative rotation scenarios: validate 2-6 candidate sequences side by side, best first. */
rotation.post('/compare', requirePermission('rotation.view'), ah(async (req, res) => {
  const scenarios: any[] = Array.isArray(req.body && req.body.scenarios) ? req.body.scenarios : [];
  if (scenarios.length < 2 || scenarios.length > 6) throw badRequest('give 2-6 scenarios');
  const spy = Math.min(4, Math.max(1, Number(req.body.seasons_per_year) || 1));
  const keys = new Set<number | string>();
  for (const sc of scenarios) {
    if (!Array.isArray(sc.crops) || !sc.crops.length || sc.crops.length > 40) throw badRequest('each scenario needs 1-40 crops (null = fallow)');
    for (const k of sc.crops) if (k != null) keys.add(k);
  }
  const out = rankScenarios(scenarios, await loadCropTraits(req, Array.from(keys)), spy);
  res.json({ data: { scenarios: out, best: out[0].name, note: 'Ranked: valid rotations first, then by score. Scores come from the same rules as the rotation check (R1-R5).' } });
}));

/** Validate an unsaved sequence of crop ids/codes (designer preview). */
rotation.post('/check', requirePermission('rotation.view'), ah(async (req, res) => {
  const seq: (number | string | null)[] = Array.isArray(req.body && req.body.crops) ? req.body.crops : [];
  if (!seq.length) throw badRequest('crops must be a non-empty array of crop ids/codes (null = fallow)');
  const traits = await loadCropTraits(req, seq.filter((x): x is number | string => x != null));
  const find = (k: any) => traits.find((t: any) => t.id === Number(k) || t.code === k);
  const unknown = seq.filter((k) => k != null && !find(k));
  if (unknown.length) throw badRequest(`unknown crops: ${unknown.join(', ')}`);
  res.json({ data: validateRotation(seq.map((k, i) => ({ sequence_no: i + 1, crop: k == null ? null : toRotationCrop(find(k)) })), Number(req.body.seasons_per_year) || 1) });
}));

/** Validate each scenario with the rotation rules and rank: valid first, then by score (pure; exported for tests). */
export function rankScenarios(scenarios: { name?: string; crops: (number | string | null)[] }[], traits: any[], spy: number) {
  const find = (k: any) => traits.find((t: any) => t.id === Number(k) || t.code === k);
  const out = scenarios.map((sc, i) => {
    const unknown = sc.crops.filter((k) => k != null && !find(k));
    if (unknown.length) throw badRequest(`unknown crops: ${unknown.join(', ')}`);
    const result = validateRotation(sc.crops.map((k, j) => ({ sequence_no: j + 1, crop: k == null ? null : toRotationCrop(find(k)) })), spy);
    return { name: String(sc.name || `Scenario ${i + 1}`).slice(0, 80), crops: sc.crops, names: sc.crops.map((k) => (k == null ? 'Fallow' : find(k).common_name)), ...result };
  });
  out.sort((a, b) => (Number(b.valid) - Number(a.valid)) || (b.score - a.score));
  return out;
}

// ------------------------------------------------------------------ intercropping
export const intercropping = Router();

intercropping.get('/relationships', requirePermission('intercropping.view'), ah(async (req, res) => {
  // only pairs whose crops are both visible to the user (reference crops plus their organisation's own)
  const org = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  const rel = req.query.relationship ? String(req.query.relationship) : null;
  res.json({ data: await db.query(
    `SELECT cc.id, a.code AS crop_a, a.common_name AS crop_a_name, b.code AS crop_b, b.common_name AS crop_b_name, cc.score, cc.relationship, cc.reason, cc.source
       FROM crop_compatibility cc JOIN crops a ON a.id = cc.crop_a_id JOIN crops b ON b.id = cc.crop_b_id
      WHERE (a.organization_id IS NULL OR ? IS NULL OR a.organization_id = ?) AND (b.organization_id IS NULL OR ? IS NULL OR b.organization_id = ?)
        AND (? IS NULL OR cc.relationship = ?)
      ORDER BY cc.score DESC`, [org, org, org, org, rel, rel]) });
}));

const toIntercrop = (c: any): IntercropCrop => ({
  code: c.code, name: c.common_name, family: c.family, days: Number(c.growth_duration_days || 100),
  root_depth_m: Number(c.root_depth_m || 0.5), height_m: Number(c.mature_height_m || 0.5),
  shade_tolerance: c.shade_tolerance || 'low', water_need: c.water_need || 'medium', light_need: c.light_need, n_fixer: !!c.is_nitrogen_fixer,
});

async function compatFor(a: any, b: any) {
  return one<any>(db, 'SELECT score, relationship, reason FROM crop_compatibility WHERE (crop_a_id = ? AND crop_b_id = ?) OR (crop_a_id = ? AND crop_b_id = ?)', [a.id, b.id, b.id, a.id]);
}

intercropping.post('/evaluate', requirePermission('intercropping.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    crops: { type: 'array', required: true },
    system_type: { type: 'string', enum: ['mixed', 'row', 'strip', 'relay', 'companion', 'alley', 'temporal'] },
  });
  if (d.crops.length < 2 || d.crops.length > 5) throw badRequest('give 2-5 crops');
  const traits = await loadCropTraits(req, d.crops);
  if (traits.length !== new Set(d.crops.map(String)).size) throw badRequest('one or more crops are unknown');
  const pairs = [];
  for (let i = 0; i < traits.length; i++) {
    for (let j = i + 1; j < traits.length; j++) {
      const c = await compatFor(traits[i], traits[j]);
      pairs.push(evaluatePair(toIntercrop(traits[i]), toIntercrop(traits[j]), c ? { score: Number(c.score), relationship: c.relationship, reason: c.reason } : null, d.system_type || 'row'));
    }
  }
  const overall = Math.min(...pairs.map((p) => p.overall_score));
  res.json({ data: { system_type: d.system_type || 'row', overall_score: overall, rating: overall >= 70 ? 'good' : overall >= 55 ? 'fair' : 'poor',
    note: 'The overall score is the weakest pair: one bad pairing undermines the whole system.', pairs } });
}));

intercropping.post('/recommend', requirePermission('intercropping.view'), ah(async (req, res) => {
  const main = await loadCropTraits(req, [req.body && req.body.crop]);
  if (!main.length) throw badRequest('crop (id or code) is required');
  const org = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  const all = await loadCropTraits(req, (await db.query<any[]>('SELECT id FROM crops WHERE is_perennial = 0 AND (organization_id IS NULL OR ? IS NULL OR organization_id = ?)', [org, org])).map((r) => r.id));
  const out = [];
  for (const c of all) {
    if (c.id === main[0].id) continue;
    const comp = await compatFor(main[0], c);
    out.push(evaluatePair(toIntercrop(main[0]), toIntercrop(c), comp ? { score: Number(comp.score), relationship: comp.relationship, reason: comp.reason } : null, String(req.body.system_type || 'row')));
  }
  out.sort((a, b) => b.overall_score - a.overall_score);
  res.json({ data: out.slice(0, Math.min(20, Math.max(1, Number(req.body.limit) || 5))) });
}));

// ------------------------------------------------------------------ irrigation
export const irrigation = Router();

irrigation.post('/calculate', requirePermission('irrigation.view'), ah(async (req, res) => {
  const body = { ...(req.body || {}) };
  if (body.crop_id && body.kc == null && body.growth_stage) {
    const st = await one<any>(db, 'SELECT kc FROM crop_growth_stages WHERE crop_id = ? AND stage_name = ?', [Number(body.crop_id), String(body.growth_stage)]);
    if (!st) throw badRequest('no Kc for that crop and growth stage');
    body.kc = Number(st.kc);
  }
  try {
    res.json({ data: irrigationRequirement(body) });
  } catch (e) {
    if (e instanceof RangeError) throw badRequest(e.message);
    throw e;
  }
}));

irrigation.use('/zones', crudRouter({
  table: 'irrigation_zones', entity: 'irrigation_zone', module: 'irrigation', filters: ['farm_id', 'field_id', 'method'],
  parents: { farm_id: 'farms', field_id: 'fields', water_source_id: 'water_sources' },
  schema: {
    farm_id: { type: 'integer', required: true, min: 1 }, field_id: { type: 'integer', min: 1 }, water_source_id: { type: 'integer', min: 1 },
    name: { type: 'string', required: true },
    method: { type: 'string', required: true, enum: ['drip', 'sprinkler', 'micro_sprinkler', 'furrow', 'flood', 'pivot', 'subsurface'] },
    area_m2: { type: 'number', min: 0 }, efficiency_pct: { type: 'number', min: 1, max: 100 }, geojson: { type: 'string', maxLength: 5000000 },
  },
}));

irrigation.get('/schedules', requirePermission('irrigation.view'), ah(async (req, res) => {
  const s = scopeSql(req, 'z');
  res.json({ data: await db.query(`SELECT sc.*, z.name AS zone_name FROM irrigation_schedules sc JOIN irrigation_zones z ON z.id = sc.irrigation_zone_id
                                    WHERE ${s.sql} ORDER BY sc.start_date DESC LIMIT 500`, s.params) });
}));

irrigation.post('/schedules', requirePermission('irrigation.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    irrigation_zone_id: { type: 'integer', required: true, min: 1 }, start_date: { type: 'date', required: true }, end_date: { type: 'date' },
    interval_days: { type: 'integer', min: 1, max: 365 }, depth_mm: { type: 'number', min: 0, max: 500 }, duration_min: { type: 'number', min: 0 },
    source: { type: 'string', enum: ['manual', 'calculated', 'ai_recommended'] },
  });
  const zone = await getScoped(req, 'irrigation_zones', d.irrigation_zone_id, 'irrigation zone');
  const id = await transaction(async (q) => {
    const r = await q.query<any>(`INSERT INTO irrigation_schedules (irrigation_zone_id, start_date, end_date, interval_days, depth_mm, duration_min, source, status, created_by)
                                  VALUES (?,?,?,?,?,?,?, 'draft', ?)`,
      [zone.id, d.start_date, d.end_date, d.interval_days, d.depth_mm, d.duration_min, d.source || 'manual', req.user!.id]);
    await audit(req, 'create', 'irrigation_schedule', r.insertId, { after: d, orgId: zone.organization_id }, q);
    return r.insertId;
  });
  res.status(201).json({ data: { id, status: 'draft', note: 'Schedules are plans only; CLIS never operates irrigation equipment.' } });
}));
