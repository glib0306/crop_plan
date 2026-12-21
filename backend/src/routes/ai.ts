/**
 * AI endpoints (FR-025..FR-031, SRS 9). The backend gathers the input data from the
 * database, the local Python service computes, and every result is stored as a
 * prediction plus a PENDING recommendation for professional review.
 */
import { Request, Router } from 'express';
import { db, one, transaction } from '../db';
import { ah, badRequest, forbidden, notFound, pagination, validate } from '../http';
import { calculateSpacing } from '../lib/spacing';
import { evaluatePair } from '../lib/intercrop';
import { audit } from '../middleware/audit';
import { orgScope, requirePermission } from '../middleware/auth';
import { callAi, getJob, recordRecommendation, startJob } from '../services/ai';
import { getScoped } from './crud';
import { getCrop } from './crops';
import { loadCropTraits } from './planning';

const r = Router();

/** Crop profiles in the shape the AI service expects. */
export async function loadCropProfiles(req: Request, codes?: string[]) {
  const org = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  const rows = await db.query<any[]>(
    `SELECT c.id, c.code, c.common_name, c.category, c.growth_duration_days, c.is_perennial, c.is_nitrogen_fixer, f.scientific_name AS family,
            f.min_rotation_gap_seasons, q.*, ch.root_depth_m, ch.mature_height_m,
            (SELECT MAX(v.potential_yield_t_ha) FROM crop_varieties v WHERE v.crop_id = c.id) AS potential_t_ha,
            (SELECT s.row_spacing_m FROM crop_spacing_rules s WHERE s.crop_id = c.id ORDER BY s.system = 'open_field' DESC LIMIT 1) AS row_spacing_m,
            (SELECT s.plant_spacing_m FROM crop_spacing_rules s WHERE s.crop_id = c.id ORDER BY s.system = 'open_field' DESC LIMIT 1) AS plant_spacing_m
       FROM crops c JOIN crop_families f ON f.id = c.family_id JOIN crop_requirements q ON q.crop_id = c.id
       LEFT JOIN crop_characteristics ch ON ch.crop_id = c.id
      WHERE (c.organization_id IS NULL OR ? IS NULL OR c.organization_id = ?) AND (? IS NULL OR c.code IN (?))`,
    [org, org, codes && codes.length ? 1 : null, codes && codes.length ? codes : ['']]);
  const stages = await db.query<any[]>('SELECT crop_id, stage_name, duration_days, kc FROM crop_growth_stages WHERE crop_id IN (?) ORDER BY crop_id, stage_order',
    [rows.length ? rows.map((x) => x.crop_id) : [0]]);
  const n = (v: any) => (v == null ? null : Number(v));
  return rows.map((x) => ({
    code: x.code, common_name: x.common_name, family: x.family, category: x.category, days: x.growth_duration_days,
    perennial: !!x.is_perennial, n_fixer: !!x.is_nitrogen_fixer, family_gap_seasons: x.min_rotation_gap_seasons,
    temp: [n(x.temp_min_c), n(x.temp_opt_min_c), n(x.temp_opt_max_c), n(x.temp_max_c)],
    ph: [n(x.ph_min), n(x.ph_opt_min), n(x.ph_opt_max), n(x.ph_max)],
    rain: [n(x.rain_min_mm), n(x.rain_opt_min_mm), n(x.rain_opt_max_mm), n(x.rain_max_mm)],
    water_need: x.water_need, light: x.light_need, frost_tolerant: !!x.frost_tolerant, potential_t_ha: n(x.potential_t_ha), n_kg_ha: n(x.n_kg_ha),
    root_depth_m: n(x.root_depth_m), height_m: n(x.mature_height_m), row_spacing_m: n(x.row_spacing_m), plant_spacing_m: n(x.plant_spacing_m),
    stages: stages.filter((s) => s.crop_id === x.crop_id).map((s) => ({ name: s.stage_name, days: s.duration_days, kc: Number(s.kc) })),
  }));
}

/** Site conditions for a field: latest soil test + climate summary of the farm's station. Explicit inputs override. */
async function siteConditions(req: Request, fieldId: number | undefined, explicit: any) {
  const site: any = {};
  const refs: any = {};
  if (fieldId) {
    const field = await getScoped(req, 'fields', fieldId, 'field');
    refs.field_id = field.id;
    const soil = await one<any>(db, `SELECT s.id, r.* FROM soil_samples s JOIN soil_test_results r ON r.soil_sample_id = s.id
                                      WHERE s.field_id = ? ORDER BY s.sampled_on DESC LIMIT 1`, [field.id]);
    if (soil) {
      refs.soil_sample_id = soil.soil_sample_id;
      Object.assign(site, { ph: num(soil.ph), organic_matter_pct: num(soil.organic_matter_pct), texture: soil.texture_class,
        ec_ds_m: num(soil.ec_ds_m), n_mg_kg: num(soil.n_mg_kg), p_mg_kg: num(soil.p_mg_kg), k_mg_kg: num(soil.k_mg_kg) });
    }
    const clim = await one<any>(db, `SELECT st.id AS station_id, AVG(o.tmean_c) AS tmean, MIN(o.tmin_c) AS tmin, MAX(o.tmax_c) AS tmax,
                                            SUM(o.rain_mm) / GREATEST(COUNT(DISTINCT YEAR(o.observed_on)), 1) AS rain_year, SUM(o.frost) AS frost_days,
                                            COUNT(*) AS days
                                       FROM climate_stations st JOIN climate_observations o ON o.station_id = st.id
                                      WHERE st.farm_id = ? AND o.observed_on > DATE_SUB(CURDATE(), INTERVAL 3 YEAR) GROUP BY st.id ORDER BY days DESC LIMIT 1`, [field.farm_id]);
    if (clim && clim.days > 300) {
      refs.climate_station_id = clim.station_id;
      Object.assign(site, { temp_mean_c: num(clim.tmean), temp_min_c: num(clim.tmin), temp_max_c: num(clim.tmax), rainfall_mm: num(clim.rain_year), frost_risk: Number(clim.frost_days) > 0 });
    }
    const hist = await db.query<any[]>(`SELECT c.code, y.yield_t_ha FROM yield_measurements y JOIN crop_allocations a ON a.id = y.allocation_id
                                          JOIN crops c ON c.id = a.crop_id WHERE a.field_id = ? ORDER BY y.measured_on DESC LIMIT 50`, [field.id]);
    if (hist.length) site.historical_yields = hist.map((h) => ({ crop: h.code, yield_t_ha: Number(h.yield_t_ha) }));
  }
  for (const [k, v] of Object.entries(explicit || {})) if (v !== null && v !== undefined && v !== '') site[k] = v;
  return { site, refs };
}
const num = (v: any) => (v == null ? undefined : Number(v));

/**
 * FR-030: recent reference ET0 from the farm's own climate records (mean of the latest 7 daily values of the
 * station with the most recent data). Returns null when there are no stored ET0 values.
 */
export async function recentEt0(farmId: number): Promise<{ et0_mm_day: number; source: string } | null> {
  const st = await one<any>(db, `SELECT st.id, st.name, MAX(o.observed_on) AS last FROM climate_stations st JOIN climate_observations o ON o.station_id = st.id
                                  WHERE st.farm_id = ? AND o.et0_mm IS NOT NULL GROUP BY st.id, st.name ORDER BY last DESC LIMIT 1`, [farmId]);
  if (!st) return null;
  const rows = await db.query<any[]>('SELECT observed_on, et0_mm FROM climate_observations WHERE station_id = ? AND et0_mm IS NOT NULL ORDER BY observed_on DESC LIMIT 7', [st.id]);
  if (!rows.length) return null;
  const mean = rows.reduce((a, r) => a + Number(r.et0_mm), 0) / rows.length;
  const d = (x: any) => new Date(x).toISOString().slice(0, 10);
  const ageDays = (Date.now() - new Date(rows[0].observed_on).getTime()) / 86400000;
  return { et0_mm_day: Math.round(mean * 100) / 100,
    source: `station "${st.name}", mean of ${rows.length} day(s) ${d(rows[rows.length - 1].observed_on)} to ${d(rows[0].observed_on)}${ageDays > 30 ? ' (older than 30 days: enter current ET0 if conditions changed)' : ''}` };
}

/** FR-031: the deployed trained version for a task, if any; the AI service verifies and loads it. */
async function deployedModel(task: string) {
  const v = await one<any>(db, `SELECT m.code, v.version, v.artifact_path, v.metrics FROM ai_model_versions v JOIN ai_models m ON m.id = v.model_id
                                 WHERE m.task = ? AND v.status = 'deployed' AND v.artifact_path IS NOT NULL ORDER BY v.deployed_at DESC LIMIT 1`, [task]);
  if (!v) return undefined;
  let sha: string | undefined;
  try { sha = v.metrics ? JSON.parse(v.metrics).model_sha256 : undefined; } catch { sha = undefined; }
  return { code: v.code, version: v.version, artifact_path: v.artifact_path, sha256: sha };
}

r.post('/crop-suitability', requirePermission('ai.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, { field_id: { type: 'integer', min: 1 }, site: { type: 'object' }, crops: { type: 'array' } });
  const { site, refs } = await siteConditions(req, d.field_id, d.site);
  const crops = await loadCropProfiles(req, d.crops);
  const out = await callAi('/v1/crop-suitability', { site, crops, deployed_model: await deployedModel('crop_suitability') });
  res.json({ data: { ...(await recordRecommendation(orgScope(req, true), req.user!.id, 'crop_suitability', refs, { site }, out)), site_used: site } });
}));

r.post('/yield-prediction', requirePermission('ai.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    allocation_id: { type: 'integer', min: 1 }, crop: { type: 'string' }, area_m2: { type: 'number', min: 0.01 },
    plant_population: { type: 'integer', min: 1 }, planting_date: { type: 'date' }, site: { type: 'object' }, field_id: { type: 'integer', min: 1 },
    variety_id: { type: 'integer', min: 1 }, irrigated: { type: 'boolean' },
    fertiliser_level: { type: 'string', enum: ['none', 'low', 'medium', 'recommended', 'high'] },
  });
  let crop = d.crop, area = d.area_m2, pop = d.plant_population, fieldId = d.field_id, planting = d.planting_date, varietyId = d.variety_id;
  const refs: any = {};
  if (d.allocation_id) {
    const a = await getScoped(req, 'crop_allocations', d.allocation_id, 'allocation');
    const c = await one<any>(db, 'SELECT code FROM crops WHERE id = ?', [a.crop_id]);
    crop = c.code; area = Number(a.allocated_area_m2); pop = a.plant_population; fieldId = a.field_id || fieldId;
    planting = a.planting_date ? String(a.planting_date).slice(0, 10) : planting; varietyId = a.variety_id || varietyId;
    refs.allocation_id = a.id;
  }
  if (!crop || !area) throw badRequest('give allocation_id, or crop and area_m2');
  const s = await siteConditions(req, fieldId, d.site);
  const profiles = await loadCropProfiles(req, [crop]);
  if (!profiles.length) throw badRequest('unknown crop or crop has no requirement data');
  const cropRow = await one<any>(db, 'SELECT id FROM crops WHERE code = ?', [crop]);
  const management: any = { irrigated: d.irrigated, fertiliser_level: d.fertiliser_level };
  if (varietyId) {
    const v = await one<any>(db, 'SELECT * FROM crop_varieties WHERE id = ? AND crop_id = ?', [varietyId, cropRow.id]);
    if (!v) throw badRequest('variety does not belong to this crop');
    management.variety = { name: v.name, potential_t_ha: v.potential_yield_t_ha == null ? null : Number(v.potential_yield_t_ha), maturity_days: v.maturity_days };
    refs.variety_id = v.id;
  }
  management.planting_windows = (await db.query<any[]>('SELECT plant_start_month, plant_end_month FROM crop_seasons WHERE crop_id = ?', [cropRow.id]))
    .map((x) => [x.plant_start_month, x.plant_end_month]);
  const out = await callAi('/v1/yield-prediction', { crop: profiles[0], area_m2: area, plant_population: pop, planting_date: planting, site: s.site,
    management, deployed_model: await deployedModel('yield_prediction') });
  res.json({ data: { ...(await recordRecommendation(orgScope(req, true), req.user!.id, 'yield_prediction', { ...refs, ...s.refs },
      { crop, area, pop, planting_date: planting, management }, out)),
    note: 'Predicted yield. Record measured yield separately under Harvest; predictions never overwrite measurements.' } });
}));

r.post('/irrigation', requirePermission('ai.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    crop: { type: 'string', required: true }, growth_stage: { type: 'string' }, days_after_planting: { type: 'integer', min: 0 },
    field_id: { type: 'integer', min: 1 }, method: { type: 'string' }, area_m2: { type: 'number', min: 0.01, required: true },
    weather: { type: 'object' }, soil: { type: 'object' }, available_water_m3: { type: 'number', min: 0 }, horizon_days: { type: 'integer', min: 1, max: 60 },
    farm_id: { type: 'integer', min: 1 },
  });
  const profiles = await loadCropProfiles(req, [d.crop]);
  if (!profiles.length) throw badRequest('unknown crop');
  const s = await siteConditions(req, d.field_id, {});
  const weather: any = { ...(d.weather || {}) };
  let et0Source = weather.et0_mm_day != null && weather.et0_mm_day !== '' ? 'entered by the user' : null;
  if (!et0Source) {
    delete weather.et0_mm_day;
    const farmId = d.field_id ? (await getScoped(req, 'fields', d.field_id, 'field')).farm_id : d.farm_id ? (await getScoped(req, 'farms', d.farm_id, 'farm')).id : null;
    const e = farmId ? await recentEt0(farmId) : null;
    if (e) { weather.et0_mm_day = e.et0_mm_day; weather.et0_source = e.source; et0Source = e.source; s.refs.et0_source = e.source; }
  }
  const out = await callAi('/v1/irrigation', { ...d, weather, crop: profiles[0], site: s.site });
  res.json({ data: { ...(await recordRecommendation(orgScope(req, true), req.user!.id, 'irrigation', s.refs, { ...d, weather }, out)),
    et0_source: et0Source || 'none: a default of 5 mm/day was assumed', safety: 'Advisory only. CLIS does not and will not operate pumps or valves.' } });
}));

r.post('/rotation', requirePermission('ai.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    previous_crops: { type: 'array' }, seasons: { type: 'integer', min: 1, max: 8, required: true },
    candidates: { type: 'array' }, field_id: { type: 'integer', min: 1 }, seasons_per_year: { type: 'integer', min: 1, max: 4 },
  });
  let previous: string[] = (d.previous_crops || []).map(String);
  const refs: any = {};
  if (d.field_id && !previous.length) {
    const f = await getScoped(req, 'fields', d.field_id, 'field');
    refs.field_id = f.id;
    previous = (await db.query<any[]>(`SELECT c.code FROM crop_allocations a JOIN crops c ON c.id = a.crop_id WHERE a.field_id = ? AND a.status <> 'cancelled'
                                        ORDER BY a.planting_date DESC LIMIT 6`, [f.id])).map((x) => x.code).reverse();
  }
  const crops = await loadCropProfiles(req, d.candidates && d.candidates.length ? Array.from(new Set([...d.candidates.map(String), ...previous])) : undefined);
  const s = await siteConditions(req, d.field_id, {});
  const out = await callAi('/v1/rotation', { previous, seasons: d.seasons, crops, seasons_per_year: d.seasons_per_year || 1, site: s.site });
  res.json({ data: await recordRecommendation(orgScope(req, true), req.user!.id, 'rotation', { ...refs, previous }, d, out) });
}));

r.post('/intercropping', requirePermission('ai.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, { crops: { type: 'array', required: true }, system_type: { type: 'string' } });
  if (d.crops.length !== 2) throw badRequest('give exactly 2 crops (use /intercropping/evaluate for more)');
  const t = await loadCropTraits(req, d.crops);
  if (t.length !== 2) throw badRequest('unknown crop');
  const comp = await one<any>(db, 'SELECT score, relationship, reason FROM crop_compatibility WHERE (crop_a_id = ? AND crop_b_id = ?) OR (crop_a_id = ? AND crop_b_id = ?)', [t[0].id, t[1].id, t[1].id, t[0].id]);
  const conv = (c: any) => ({ code: c.code, name: c.common_name, family: c.family, days: Number(c.growth_duration_days || 100), root_depth_m: Number(c.root_depth_m || 0.5),
    height_m: Number(c.mature_height_m || 0.5), shade_tolerance: c.shade_tolerance || 'low', water_need: c.water_need || 'medium', n_fixer: !!c.is_nitrogen_fixer });
  const result = evaluatePair(conv(t[0]), conv(t[1]), comp ? { score: Number(comp.score), relationship: comp.relationship, reason: comp.reason } : null, d.system_type || 'row');
  const out = { model_code: 'INTER_RULE', model_version: '1.0.0-rules', result, confidence: comp ? 0.7 : 0.45,
    uncertainty: comp ? 'Rule-based; weights not yet calibrated on local trials.' : 'No recorded relationship for this pair; based on generic traits only.',
    explanation: Object.entries(result.factors).map(([k, v]) => `${k}: ${v.score} - ${v.explanation}`) };
  res.json({ data: await recordRecommendation(orgScope(req, true), req.user!.id, 'intercropping', { crops: d.crops }, d, out) });
}));

/** FR-026 allocation optimisation runs as a job (job id + status, SRS 8.15). */
r.post('/crop-allocation', requirePermission('ai.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    total_area_m2: { type: 'number', required: true, min: 1 }, water_available_m3: { type: 'number', min: 0 },
    crops: { type: 'array', required: true }, objective: { type: 'string', enum: ['gross_margin', 'production'] },
    field_id: { type: 'integer', min: 1 }, previous_crop: { type: 'string', maxLength: 64 },
    nitrogen_available_kg: { type: 'number', min: 0 }, et0_mm_day: { type: 'number', min: 0, max: 20 },
  });
  if (!d.crops.length || d.crops.length > 30) throw badRequest('give 1-30 candidate crops');
  for (const c of d.crops) {
    validate<any>(c, { code: { type: 'string', required: true, maxLength: 64 }, price_per_t: { type: 'number', min: 0 }, cost_per_ha: { type: 'number', min: 0 },
      min_share_pct: { type: 'number', min: 0, max: 100 }, max_share_pct: { type: 'number', min: 0, max: 100 } });
  }
  const s = await siteConditions(req, d.field_id, {});
  // previous crop: given, else the most recent non-cancelled allocation on the field
  let previous: string | null = d.previous_crop ? String(d.previous_crop).toUpperCase() : null;
  if (!previous && d.field_id) {
    const p = await one<any>(db, `SELECT c.code FROM crop_allocations a JOIN crops c ON c.id = a.crop_id WHERE a.field_id = ? AND a.status <> 'cancelled'
                                   ORDER BY a.planting_date DESC, a.id DESC LIMIT 1`, [d.field_id]);
    if (p) { previous = p.code; s.refs.previous_crop = p.code; }
  }
  const profiles = await loadCropProfiles(req, Array.from(new Set([...d.crops.map((c: any) => String(c.code)), ...(previous ? [previous] : [])])));
  let et0: any = d.et0_mm_day != null ? { et0_mm_day: d.et0_mm_day, source: 'entered by the user' } : null;
  if (!et0 && d.field_id) et0 = await recentEt0((await getScoped(req, 'fields', d.field_id, 'field')).farm_id);
  const orgId = orgScope(req, true); // write scope: a super administrator's result is filed under their own organisation for review
  const input = { ...d, previous_crop: previous };
  const job = await startJob(orgId, req.user!.id, 'crop_allocation', input, async () => {
    const out = await callAi('/v1/crop-allocation', { ...input, profiles, site: s.site, et0_mm_day: et0 ? et0.et0_mm_day : undefined, et0_source: et0 ? et0.source : undefined }, 120000);
    return recordRecommendation(orgId, req.user!.id, 'crop_allocation', s.refs, input, out);
  });
  res.status(202).json({ data: { job_id: job.uid, status: job.status, status_url: `/api/v1/ai/jobs/${job.uid}` } });
}));

r.get('/jobs/:uid', requirePermission('ai.view'), ah(async (req, res) => {
  const j = await getJob(String(req.params.uid), orgScope(req));
  if (!j) throw notFound('job');
  res.json({ data: j });
}));

r.get('/models', requirePermission('ai.view'), ah(async (_req, res) => {
  const models = await db.query<any[]>(
    `SELECT m.*, v.version AS deployed_version, v.metrics, v.deployed_at FROM ai_models m
       LEFT JOIN ai_model_versions v ON v.model_id = m.id AND v.status = 'deployed' ORDER BY m.task, m.code`);
  let service: any = null;
  try { service = await callAi('/health', undefined, 3000); } catch (e) { service = { status: 'unavailable', error: (e as Error).message }; }
  res.json({ data: { models, service } });
}));

/** FR-031/FR-035 prediction history with filters. The output summary keeps predicted values apart from any measurement. */
r.get('/predictions', requirePermission('ai.view'), ah(async (req, res) => {
  const { limit, offset, page } = pagination(req);
  const org = orgScope(req);
  const task = req.query.task ? String(req.query.task) : null;
  const from = req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from)) ? String(req.query.from) : null;
  const to = req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to)) ? String(req.query.to) : null;
  const rows = await db.query<any[]>(
    `SELECT p.id, p.task, p.confidence, p.input_refs, p.output_data, p.created_at, u.username, r.recommendation_uid, r.approval_status
       FROM ai_predictions p LEFT JOIN users u ON u.id = p.requested_by LEFT JOIN ai_recommendations r ON r.prediction_id = p.id
      WHERE (? IS NULL OR p.organization_id = ?) AND (? IS NULL OR p.task = ?) AND (? IS NULL OR p.created_at >= ?) AND (? IS NULL OR p.created_at < DATE_ADD(?, INTERVAL 1 DAY))
      ORDER BY p.id DESC LIMIT ? OFFSET ?`, [org, org, task, task, from, from, to, to, limit, offset]);
  const model = req.query.model ? String(req.query.model) : null;
  const out = rows.map((x) => {
    let o: any = {};
    try { o = JSON.parse(x.output_data || '{}'); } catch { o = {}; }
    let refs: any = {};
    try { refs = JSON.parse(x.input_refs || '{}'); } catch { refs = {}; }
    const res0 = o.result || {};
    const summary = x.task === 'yield_prediction' ? `${res0.yield_t_ha} t/ha predicted (${(res0.interval_t_ha || []).join('–')})`
      : x.task === 'crop_suitability' ? (res0.ranking || []).slice(0, 3).map((c: any) => `${c.crop_name} ${c.class}`).join(', ')
      : x.task === 'crop_allocation' ? (res0.status !== 'optimal' ? res0.reason
        : (res0.allocation || []).length ? res0.allocation.map((a: any) => `${a.crop} ${a.share_pct}%`).join(', ')
        : `nothing allocated (${res0.total_area_ha} ha left unallocated)`)
      : x.task === 'irrigation' ? `every ${res0.suggested_interval_days} d, ${res0.gross_depth_per_event_mm} mm gross`
      : x.task === 'rotation' ? ((res0.alternatives || [])[0] || { names: [] }).names.join(' → ') : '';
    return { id: x.id, task: x.task, model: o.model_code, model_version: o.model_version, confidence: x.confidence == null ? null : Number(x.confidence),
      uncertainty: o.uncertainty, summary, input_refs: refs, created_at: x.created_at, username: x.username, recommendation_uid: x.recommendation_uid, approval_status: x.approval_status };
  }).filter((x) => !model || x.model === model);
  res.json({ data: out, page, limit });
}));

r.get('/predictions/:id', requirePermission('ai.view'), ah(async (req, res) => {
  const org = orgScope(req);
  const p = await one<any>(db, 'SELECT * FROM ai_predictions WHERE id = ? AND (? IS NULL OR organization_id = ?)', [Number(req.params.id) || 0, org, org]);
  if (!p) throw notFound('prediction');
  const j = (v: any) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  res.json({ data: { id: p.id, task: p.task, created_at: p.created_at, confidence: p.confidence == null ? null : Number(p.confidence),
    input_refs: j(p.input_refs), input: j(p.input_data), output: j(p.output_data) } });
}));

r.get('/recommendations', requirePermission('ai.view'), ah(async (req, res) => {
  const org = orgScope(req);
  const status = req.query.status ? String(req.query.status) : null;
  res.json({ data: await db.query(
    `SELECT recommendation_uid, model_code, model_version, task, confidence, uncertainty, explanation, input_refs, result, approval_status, created_at, reviewed_at, review_comment,
            (SELECT COUNT(*) FROM audit_logs l WHERE l.entity_type = 'ai_recommendation' AND l.entity_id = ai_recommendations.recommendation_uid AND l.action = 'apply') AS applied
       FROM ai_recommendations WHERE (? IS NULL OR organization_id = ?) AND (? IS NULL OR approval_status = ?) ORDER BY id DESC LIMIT 200`,
    [org, org, status, status]).then((rows: any[]) => rows.map((x) => {
      const j = (v: any) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
      return { ...x, explanation: j(x.explanation), input_refs: j(x.input_refs), result: j(x.result), applied: Number(x.applied) > 0 };
    })) });
}));

/** Professional review (SRS 9.5). Approval records the decision only; it never edits layouts or allocations. */
r.post('/recommendations/:uid/review', requirePermission('ai.approve'), ah(async (req, res) => {
  const d = validate<any>(req.body, { decision: { type: 'string', required: true, enum: ['approved', 'rejected'] }, comment: { type: 'string', maxLength: 2000 } });
  const org = orgScope(req);
  const rec = await one<any>(db, 'SELECT * FROM ai_recommendations WHERE recommendation_uid = ? AND (? IS NULL OR organization_id = ?)', [req.params.uid, org, org]);
  if (!rec) throw notFound('recommendation');
  if (rec.approval_status !== 'pending') throw badRequest(`recommendation already ${rec.approval_status}`);
  await db.query('UPDATE ai_recommendations SET approval_status = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(), review_comment = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
    [d.decision, req.user!.id, d.comment || null, rec.id]);
  await audit(req, `review_${d.decision}`, 'ai_recommendation', rec.recommendation_uid, { after: d, orgId: rec.organization_id });
  res.json({ data: { recommendation_id: rec.recommendation_uid, approval_status: d.decision } });
}));

/**
 * Apply an APPROVED crop-allocation recommendation as new PLANNED allocations on a field (SRS 9.5: a person
 * approves first, then explicitly applies). Existing allocations are never changed; each recommendation can be
 * applied once, and the field's usable area is checked.
 */
r.post('/recommendations/:uid/apply', requirePermission('allocations.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, { field_id: { type: 'integer', min: 1 }, planting_date: { type: 'date' } });
  const org = orgScope(req);
  const created = await transaction(async (q) => {
    const rec = (await q.query<any[]>('SELECT * FROM ai_recommendations WHERE recommendation_uid = ? AND (? IS NULL OR organization_id = ?) FOR UPDATE', [req.params.uid, org, org]))[0];
    if (!rec) throw notFound('recommendation');
    if (rec.task !== 'crop_allocation') throw badRequest('only crop-allocation recommendations can be applied');
    if (rec.approval_status !== 'approved') throw forbidden(`the recommendation is ${rec.approval_status}; it must be approved by a reviewer before it is applied`);
    const done = (await q.query<any[]>("SELECT id FROM audit_logs WHERE entity_type = 'ai_recommendation' AND entity_id = ? AND action = 'apply' LIMIT 1", [rec.recommendation_uid]))[0];
    if (done) throw badRequest('this recommendation has already been applied');
    const result = JSON.parse(rec.result || '{}');
    if (result.status !== 'optimal' || !Array.isArray(result.allocation) || !result.allocation.length) throw badRequest('the recommendation has no allocation to apply');
    const refs = JSON.parse(rec.input_refs || '{}');
    const fieldId = d.field_id || refs.field_id;
    if (!fieldId) throw badRequest('give field_id: the optimisation was run without a field');
    const field = await getScoped(req, 'fields', fieldId, 'field');
    if (field.organization_id !== rec.organization_id) throw forbidden();
    const used = (await q.query<any[]>("SELECT COALESCE(SUM(allocated_area_m2), 0) AS a FROM crop_allocations WHERE field_id = ? AND status IN ('planned','approved','planted')", [field.id]))[0];
    const total = result.allocation.reduce((s: number, a: any) => s + Number(a.area_m2), 0);
    const capacity = Number(field.usable_area_m2 || field.area_m2 || 0);
    if (capacity && Number(used.a) + total > capacity * 1.0001) {
      throw badRequest(`applying would allocate ${Math.round(Number(used.a) + total)} m² on a field with ${capacity} m² usable; cancel or reduce existing allocations first`);
    }
    const ids: number[] = [];
    for (const a of result.allocation) {
      const c = (await q.query<any[]>('SELECT id FROM crops WHERE code = ? AND (organization_id IS NULL OR organization_id = ?) ORDER BY organization_id DESC LIMIT 1', [a.crop, rec.organization_id]))[0];
      if (!c) throw badRequest(`crop ${a.crop} is no longer available`);
      const crop = await getCrop(req, c.id);
      const rule = (await q.query<any[]>("SELECT * FROM crop_spacing_rules WHERE crop_id = ? ORDER BY system = 'open_field' DESC LIMIT 1", [crop.id]))[0];
      const pop = rule ? calculateSpacing({ gross_area: Number(a.area_m2), row_spacing: Number(rule.row_spacing_m), plant_spacing: Number(rule.plant_spacing_m), arrangement: rule.arrangement }).population_theoretical : null;
      let harvest: string | null = null;
      if (d.planting_date && crop.growth_duration_days && !crop.is_perennial) { const t = new Date(d.planting_date + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + crop.growth_duration_days); harvest = t.toISOString().slice(0, 10); }
      const ins = await q.query<any>(`INSERT INTO crop_allocations (organization_id, farm_id, field_id, crop_id, allocated_area_m2, planting_date, expected_harvest_date,
                                       row_spacing_m, plant_spacing_m, plant_population, status, created_by) VALUES (?,?,?,?,?,?,?,?,?,?, 'planned', ?)`,
        [field.organization_id, field.farm_id, field.id, crop.id, Number(a.area_m2), d.planting_date || null, harvest, rule ? rule.row_spacing_m : null, rule ? rule.plant_spacing_m : null, pop, req.user!.id]);
      ids.push(ins.insertId);
      await audit(req, 'create', 'crop_allocation', ins.insertId, { after: { from_recommendation: rec.recommendation_uid, crop: a.crop, area_m2: a.area_m2 }, orgId: field.organization_id }, q);
    }
    await audit(req, 'apply', 'ai_recommendation', rec.recommendation_uid, { after: { field_id: field.id, allocation_ids: ids }, orgId: rec.organization_id }, q);
    return { allocation_ids: ids, field_id: field.id };
  });
  res.status(201).json({ data: { ...created, status: 'planned', note: 'Created as planned allocations; they still go through the normal approval lifecycle.' } });
}));

/**
 * FR-031 model performance monitoring. For yield models: each allocation's last prediction made before its first
 * yield measurement is compared with the measured yield (MAE, MAPE, bias, interval coverage) per model version.
 * For every model: usage and reviewer decisions per version.
 */
r.get('/models/:code/monitoring', requirePermission('ai.view'), ah(async (req, res) => {
  const m = await one<any>(db, 'SELECT * FROM ai_models WHERE code = ?', [req.params.code]);
  if (!m) throw notFound('model');
  const org = orgScope(req);
  const task = m.task === 'allocation' ? 'crop_allocation' : m.task;
  const rows = await db.query<any[]>(
    `SELECT p.id, p.input_refs, p.output_data, p.confidence, p.created_at, r.approval_status FROM ai_predictions p LEFT JOIN ai_recommendations r ON r.prediction_id = p.id
      WHERE p.task = ? AND (? IS NULL OR p.organization_id = ?) ORDER BY p.id DESC LIMIT 5000`, [task, org, org]);
  const preds = rows.map((x) => {
    let o: any = {}, refs: any = {};
    try { o = JSON.parse(x.output_data || '{}'); } catch { o = {}; }
    try { refs = JSON.parse(x.input_refs || '{}'); } catch { refs = {}; }
    return { ...x, out: o, refs };
  }).filter((x) => x.out.model_code === m.code);
  const byVersion = new Map<string, any>();
  const v = (ver: string) => { if (!byVersion.has(ver)) byVersion.set(ver, { version: ver, predictions: 0, approved: 0, rejected: 0, pending: 0, conf_sum: 0, pairs: [] as any[] }); return byVersion.get(ver); };
  for (const p of preds) {
    const s = v(p.out.model_version || '?');
    s.predictions++; s.conf_sum += Number(p.confidence || 0);
    if (p.approval_status === 'approved') s.approved++; else if (p.approval_status === 'rejected') s.rejected++; else if (p.approval_status === 'pending') s.pending++;
  }
  if (m.task === 'yield_prediction') {
    const allocIds = Array.from(new Set(preds.map((p) => Number(p.refs.allocation_id)).filter((x) => x > 0)));
    const meas = allocIds.length ? await db.query<any[]>(`SELECT allocation_id, SUM(yield_kg) AS kg, SUM(area_m2) AS area, MIN(measured_on) AS first_on
                                                           FROM yield_measurements WHERE allocation_id IN (?) GROUP BY allocation_id`, [allocIds]) : [];
    for (const ms of meas) {
      const actual = (Number(ms.kg) / Number(ms.area)) * 10; // kg/m2 -> t/ha
      // last prediction for this allocation made before the first measurement (newest first in preds)
      // dates come back as strings (dateStrings): 'YYYY-MM-DD HH:MM:SS' compares correctly as text
      const cutoff = `${String(ms.first_on).slice(0, 10)} 23:59:59`;
      const p = preds.find((x) => Number(x.refs.allocation_id) === Number(ms.allocation_id) && String(x.created_at) <= cutoff);
      if (!p || p.out.result == null || p.out.result.yield_t_ha == null) continue;
      const iv = p.out.result.interval_t_ha || [];
      v(p.out.model_version || '?').pairs.push({ allocation_id: Number(ms.allocation_id), predicted: Number(p.out.result.yield_t_ha), actual: Math.round(actual * 1000) / 1000,
        inside: iv.length === 2 ? actual >= iv[0] && actual <= iv[1] : null });
    }
  }
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const versions = Array.from(byVersion.values()).map((s) => ({ version: s.version, predictions: s.predictions,
    mean_confidence: s.predictions ? r3(s.conf_sum / s.predictions) : null,
    reviews: { approved: s.approved, rejected: s.rejected, pending: s.pending }, accuracy: accuracyStats(s.pairs) }));
  res.json({ data: { model: m.code, task: m.task, versions,
    note: m.task === 'yield_prediction' ? 'Accuracy uses predictions linked to an allocation (predict from an allocation) and that allocation\'s measured yield.'
      : 'Accuracy against measured outcomes is only computed for yield models; other models show usage and reviewer decisions.' } });
}));

/** MAE, MAPE, bias and interval coverage of predicted vs measured yields (pure; exported for tests). */
export function accuracyStats(pairs: { predicted: number; actual: number; inside: boolean | null }[]) {
  if (!pairs.length) return null;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const withActual = pairs.filter((p) => p.actual > 0);
  const judged = pairs.filter((p) => p.inside != null);
  return { n: pairs.length, mae_t_ha: r3(pairs.reduce((a, p) => a + Math.abs(p.predicted - p.actual), 0) / pairs.length),
    mape_pct: withActual.length ? r3((100 * withActual.reduce((a, p) => a + Math.abs(p.predicted - p.actual) / p.actual, 0)) / withActual.length) : null,
    bias_t_ha: r3(pairs.reduce((a, p) => a + (p.predicted - p.actual), 0) / pairs.length),
    interval_coverage_pct: judged.length ? r3((100 * judged.filter((p) => p.inside).length) / judged.length) : null,
    pairs: pairs.slice(0, 50) };
}

/** FR-031 training: needs scikit-learn in the AI service and a local CSV dataset. */
r.post('/models/train', requirePermission('ai.manage_ai_models'), ah(async (req, res) => {
  const d = validate<any>(req.body, { model_code: { type: 'string', required: true }, dataset_path: { type: 'string', required: true, maxLength: 500 } });
  const model = await one<any>(db, 'SELECT * FROM ai_models WHERE code = ?', [d.model_code]);
  if (!model) throw notFound('model');
  const orgId = orgScope(req);
  const job = await startJob(orgId, req.user!.id, 'train', d, async () => {
    const out = await callAi('/v1/train', { model_code: model.code, task: model.task, algorithm: model.algorithm, dataset_path: d.dataset_path }, 600000);
    await db.query(`INSERT INTO ai_model_versions (model_id, version, artifact_path, metrics, status, created_by) VALUES (?,?,?,?, 'trained', ?)`,
      [model.id, out.version, out.artifact_path, JSON.stringify(out.metrics), req.user!.id]);
    return out;
  });
  await audit(req, 'train', 'ai_model', model.id, { after: d });
  res.status(202).json({ data: { job_id: job.uid, status: job.status } });
}));

r.get('/models/:code/versions', requirePermission('ai.view'), ah(async (req, res) => {
  const m = await one<any>(db, 'SELECT * FROM ai_models WHERE code = ?', [req.params.code]);
  if (!m) throw notFound('model');
  const versions = await db.query<any[]>(`SELECT v.id, v.version, v.status, v.metrics, v.artifact_path, v.deployed_at, v.created_at, u.username AS approved_by
      FROM ai_model_versions v LEFT JOIN users u ON u.id = v.approved_by WHERE v.model_id = ? ORDER BY v.id DESC`, [m.id]);
  const evals = versions.length ? await db.query<any[]>(`SELECT model_version_id, metric, value, notes, created_at FROM ai_evaluations
      WHERE model_version_id IN (${versions.map(() => '?').join(',')}) ORDER BY id`, versions.map((v) => v.id)) : [];
  res.json({ data: { model: m, versions: versions.map((v) => ({ ...v, metrics: v.metrics ? JSON.parse(v.metrics) : null,
    evaluations: evals.filter((e) => e.model_version_id === v.id) })) } });
}));

/** FR-031: record evaluation metrics for a version (e.g. from an offline hold-out test). */
r.post('/models/:code/versions/:version/evaluations', requirePermission('ai.manage_ai_models'), ah(async (req, res) => {
  const v = await one<any>(db, 'SELECT v.* FROM ai_model_versions v JOIN ai_models m ON m.id = v.model_id WHERE m.code = ? AND v.version = ?', [req.params.code, req.params.version]);
  if (!v) throw notFound('model version');
  const list: any[] = Array.isArray(req.body && req.body.metrics) ? req.body.metrics : [];
  if (!list.length || list.length > 50) throw badRequest('metrics must be a list of 1-50 {metric, value, notes}');
  const clean = list.map((x) => validate<any>(x, { metric: { type: 'string', required: true, maxLength: 64 }, value: { type: 'number', required: true }, notes: { type: 'string', maxLength: 2000 } }));
  for (const c of clean) await db.query('INSERT INTO ai_evaluations (model_version_id, metric, value, notes, created_by) VALUES (?,?,?,?,?)', [v.id, c.metric, c.value, c.notes, req.user!.id]);
  if (v.status === 'trained') await db.query("UPDATE ai_model_versions SET status = 'evaluated', updated_at = UTC_TIMESTAMP() WHERE id = ?", [v.id]);
  await audit(req, 'evaluate', 'ai_model_version', v.id, { after: clean });
  res.status(201).json({ data: { version: v.version, status: v.status === 'trained' ? 'evaluated' : v.status, recorded: clean.length } });
}));

/** Professional sign-off between evaluation and deployment. */
r.post('/models/:code/versions/:version/approve', requirePermission('ai.manage_ai_models'), ah(async (req, res) => {
  const v = await one<any>(db, 'SELECT v.* FROM ai_model_versions v JOIN ai_models m ON m.id = v.model_id WHERE m.code = ? AND v.version = ?', [req.params.code, req.params.version]);
  if (!v) throw notFound('model version');
  if (v.status !== 'evaluated') throw badRequest(`only evaluated versions can be approved (this one is ${v.status})`);
  await db.query("UPDATE ai_model_versions SET status = 'approved', approved_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?", [req.user!.id, v.id]);
  await audit(req, 'approve', 'ai_model_version', v.id, { after: { code: req.params.code, version: v.version } });
  res.json({ data: { version: v.version, status: 'approved' } });
}));

/** Deploy or roll back a model version (only one deployed version per model). */
r.post('/models/:code/deploy', requirePermission('ai.manage_ai_models'), ah(async (req, res) => {
  const d = validate<any>(req.body, { version: { type: 'string', required: true, maxLength: 32 } });
  const v = await one<any>(db, 'SELECT v.*, m.id AS mid FROM ai_model_versions v JOIN ai_models m ON m.id = v.model_id WHERE m.code = ? AND v.version = ?', [req.params.code, d.version]);
  if (!v) throw notFound('model version');
  if (['trained', 'retired'].indexOf(v.status) >= 0 && !req.body.force) throw badRequest('version must be evaluated/approved before deployment (pass force to override)');
  await db.query("UPDATE ai_model_versions SET status = 'rolled_back', updated_at = UTC_TIMESTAMP() WHERE model_id = ? AND status = 'deployed'", [v.mid]);
  await db.query("UPDATE ai_model_versions SET status = 'deployed', deployed_at = UTC_TIMESTAMP(), approved_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?", [req.user!.id, v.id]);
  await audit(req, 'deploy', 'ai_model_version', v.id, { after: { code: req.params.code, version: d.version } });
  res.json({ data: { model: req.params.code, deployed_version: d.version } });
}));

export default r;
