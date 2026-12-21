/** Dashboard (SRS 14), audit review (FR-035), reports (FR-032) and backups (SRS 12). */
import * as fs from 'fs';
import * as path from 'path';
import { Router } from 'express';
import { config } from '../config';
import { db, one } from '../db';
import { ah, badRequest, pagination, validate, queryId } from '../http';
import { toXlsx } from '../lib/xlsx';
import { audit } from '../middleware/audit';
import { orgScope, requirePermission } from '../middleware/auth';
import { callAi } from '../services/ai';

const r = Router();

r.get('/dashboard', ah(async (req, res) => {
  const org = orgScope(req);
  const p = [org, org];
  const W = '(? IS NULL OR organization_id = ?)';
  const counts = await one<any>(db, `SELECT
      (SELECT COUNT(*) FROM organizations WHERE (? IS NULL OR id = ?)) AS organizations,
      (SELECT COUNT(*) FROM farms WHERE ${W}) AS farms,
      (SELECT COALESCE(SUM(total_area_m2),0) FROM farms WHERE ${W}) AS land_area_m2,
      (SELECT COUNT(*) FROM fields WHERE ${W}) AS fields,
      (SELECT COUNT(*) FROM plots WHERE ${W}) AS plots,
      (SELECT COUNT(*) FROM crop_allocations WHERE ${W} AND status IN ('planned','approved','planted')) AS active_allocations,
      (SELECT COUNT(*) FROM ai_recommendations WHERE ${W} AND approval_status = 'pending') AS pending_recommendations`,
    [...p, ...p, ...p, ...p, ...p, ...p, ...p]);
  const distribution = await db.query(
    `SELECT c.common_name AS crop, c.color_hex AS color, ROUND(SUM(a.allocated_area_m2), 2) AS area_m2, SUM(a.plant_population) AS plants
       FROM crop_allocations a JOIN crops c ON c.id = a.crop_id WHERE (? IS NULL OR a.organization_id = ?) AND a.status IN ('planned','approved','planted')
      GROUP BY c.id ORDER BY area_m2 DESC LIMIT 12`, p);
  const upcomingPlanting = await db.query(
    `SELECT a.id, c.common_name AS crop, f.name AS field, a.planting_date, a.allocated_area_m2 FROM crop_allocations a JOIN crops c ON c.id = a.crop_id
       LEFT JOIN fields f ON f.id = a.field_id WHERE (? IS NULL OR a.organization_id = ?) AND a.status IN ('planned','approved')
        AND a.planting_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 60 DAY) ORDER BY a.planting_date LIMIT 10`, p);
  const upcomingHarvest = await db.query(
    `SELECT a.id, c.common_name AS crop, f.name AS field, a.expected_harvest_date, a.allocated_area_m2 FROM crop_allocations a JOIN crops c ON c.id = a.crop_id
       LEFT JOIN fields f ON f.id = a.field_id WHERE (? IS NULL OR a.organization_id = ?) AND a.status = 'planted'
        AND a.expected_harvest_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 60 DAY) ORDER BY a.expected_harvest_date LIMIT 10`, p);
  const costs = await one<any>(db, `SELECT COALESCE(SUM(amount),0) AS total, MIN(currency) AS currency FROM farm_expenses
                                     WHERE (? IS NULL OR organization_id = ?) AND incurred_on >= DATE_SUB(CURDATE(), INTERVAL 1 YEAR)`, p);
  const production = await one<any>(db, `SELECT COALESCE(SUM(y.yield_kg),0) AS measured_kg FROM yield_measurements y JOIN crop_allocations a ON a.id = y.allocation_id
                                          WHERE (? IS NULL OR a.organization_id = ?) AND y.measured_on >= DATE_SUB(CURDATE(), INTERVAL 1 YEAR)`, p);
  // Expected production of active allocations = area × variety potential yield (or the best variety of the crop
  // when none is chosen). This is a potential, not a prediction or a measurement, and is reported separately.
  const expected = await one<any>(db, `SELECT COALESCE(SUM(a.allocated_area_m2 / 10000 * COALESCE(v.potential_yield_t_ha,
                                              (SELECT MAX(v2.potential_yield_t_ha) FROM crop_varieties v2 WHERE v2.crop_id = a.crop_id))), 0) * 1000 AS expected_kg,
                                              COUNT(*) AS allocations,
                                              SUM(COALESCE(v.potential_yield_t_ha, (SELECT MAX(v2.potential_yield_t_ha) FROM crop_varieties v2 WHERE v2.crop_id = a.crop_id)) IS NULL) AS without_yield_data
                                         FROM crop_allocations a LEFT JOIN crop_varieties v ON v.id = a.variety_id
                                        WHERE (? IS NULL OR a.organization_id = ?) AND a.status IN ('planned','approved','planted')`, p);
  const water = await one<any>(db, `SELECT COALESCE(SUM(s.depth_mm / 1000 * z.area_m2),0) AS planned_m3 FROM irrigation_schedules s JOIN irrigation_zones z ON z.id = s.irrigation_zone_id
                                     WHERE (? IS NULL OR z.organization_id = ?) AND s.status = 'approved' AND s.start_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)`, p);
  const alerts: { severity: string; message: string }[] = [];
  const overdue = await one<any>(db, `SELECT COUNT(*) AS n FROM farm_operations WHERE (? IS NULL OR organization_id = ?) AND status = 'planned' AND planned_date < CURDATE()`, p);
  if (overdue && overdue.n) alerts.push({ severity: 'warning', message: `${overdue.n} planned operation(s) are overdue` });
  if (counts && counts.pending_recommendations) alerts.push({ severity: 'info', message: `${counts.pending_recommendations} AI recommendation(s) await review` });
  res.json({ data: { counts, crop_distribution: distribution, upcoming_planting: upcomingPlanting, upcoming_harvest: upcomingHarvest,
    costs_12m: costs, production_12m: production,
    expected_production: { ...expected, basis: 'active allocations: area × variety potential yield (not a prediction)' }, water_30d: water, alerts } });
}));

r.get('/audit-logs', requirePermission('audit.view'), ah(async (req, res) => {
  const { limit, offset, page } = pagination(req);
  const org = orgScope(req);
  const entity = req.query.entity_type ? String(req.query.entity_type) : null;
  const user = queryId(req, 'user_id');
  // ?actions=login,logout gives the login history (3.2); unknown names simply match nothing
  const actions = req.query.actions ? String(req.query.actions).split(',').map((x) => x.trim()).filter((x) => /^[a-z_]{1,64}$/.test(x)).slice(0, 20) : [];
  const outcome = req.query.outcome === 'failure' || req.query.outcome === 'success' ? String(req.query.outcome) : null;
  res.json({ data: await db.query(
    `SELECT a.id, a.created_at, a.action, a.entity_type, a.entity_id, a.outcome, a.ip_address, u.username, a.before_data, a.after_data
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      WHERE (? IS NULL OR a.organization_id = ?) AND (? IS NULL OR a.entity_type = ?) AND (? IS NULL OR a.user_id = ?)
        AND (? = 0 OR a.action IN (?)) AND (? IS NULL OR a.outcome = ?)
      ORDER BY a.id DESC LIMIT ? OFFSET ?`, [org, org, entity, entity, user, user, actions.length, actions.length ? actions : [''], outcome, outcome, limit, offset]), page, limit });
}));

/**
 * Record an export made in the browser (layout SVG/PNG/PDF print), so FR-035 import/export
 * records cover client-side exports too. Any signed-in user may log their own export.
 */
r.post('/audit/export-event', ah(async (req, res) => {
  const d = validate<any>(req.body, {
    entity: { type: 'string', required: true, maxLength: 64, pattern: /^[a-z_]+$/ },
    entity_id: { type: 'string', maxLength: 64, pattern: /^[A-Za-z0-9_.:-]+$/ },
    format: { type: 'string', required: true, enum: ['svg', 'png', 'pdf', 'print', 'json', 'csv', 'xlsx', 'geojson', 'kml'] },
    detail: { type: 'string', maxLength: 191 },
  });
  await audit(req, 'export', d.entity, d.entity_id || null, { after: { format: d.format, detail: d.detail, client_side: true } });
  res.status(201).json({ data: { logged: true } });
}));

/** Report export as CSV or XLSX (FR-032 / FR-033). PDF comes from the browser's print view of the reports page. */
const REPORTS: Record<string, { perm: string; sql: string }> = {
  farms: { perm: 'reports.view', sql: 'SELECT code, name, farm_type, status, total_area_m2, latitude, longitude FROM farms WHERE (? IS NULL OR organization_id = ?) ORDER BY code' },
  fields: { perm: 'reports.view', sql: 'SELECT f.code, f.name, fm.name AS farm, f.status, f.area_m2, f.usable_area_m2 FROM fields f JOIN farms fm ON fm.id = f.farm_id WHERE (? IS NULL OR f.organization_id = ?) ORDER BY fm.name, f.code' },
  crop_distribution: { perm: 'reports.view', sql: `SELECT c.common_name AS crop, COUNT(*) AS allocations, SUM(a.allocated_area_m2) AS area_m2, SUM(a.plant_population) AS plants
      FROM crop_allocations a JOIN crops c ON c.id = a.crop_id WHERE (? IS NULL OR a.organization_id = ?) AND a.status <> 'cancelled' GROUP BY c.id ORDER BY area_m2 DESC` },
  plant_population: { perm: 'reports.view', sql: `SELECT fm.name AS farm, f.name AS field, c.common_name AS crop, a.allocated_area_m2, a.row_spacing_m, a.plant_spacing_m, a.plant_population, a.planting_date
      FROM crop_allocations a JOIN crops c ON c.id = a.crop_id JOIN farms fm ON fm.id = a.farm_id LEFT JOIN fields f ON f.id = a.field_id WHERE (? IS NULL OR a.organization_id = ?) ORDER BY a.planting_date DESC` },
  soil: { perm: 'reports.view', sql: `SELECT s.sample_code, s.sampled_on, r.texture_class, r.ph, r.organic_matter_pct, r.n_mg_kg, r.p_mg_kg, r.k_mg_kg, r.ec_ds_m
      FROM soil_samples s LEFT JOIN soil_test_results r ON r.soil_sample_id = s.id WHERE (? IS NULL OR s.organization_id = ?) ORDER BY s.sampled_on DESC` },
  yield: { perm: 'reports.view', sql: `SELECT c.common_name AS crop, f.name AS field, y.measured_on, y.area_m2, y.yield_kg, y.yield_t_ha, y.method
      FROM yield_measurements y JOIN crop_allocations a ON a.id = y.allocation_id JOIN crops c ON c.id = a.crop_id LEFT JOIN fields f ON f.id = a.field_id
     WHERE (? IS NULL OR a.organization_id = ?) ORDER BY y.measured_on DESC` },
  climate: { perm: 'reports.view', sql: `SELECT s.name AS station, DATE_FORMAT(o.observed_on, '%Y-%m') AS month, COUNT(*) AS days, ROUND(MIN(o.tmin_c),1) AS tmin_c,
      ROUND(MAX(o.tmax_c),1) AS tmax_c, ROUND(AVG(o.tmean_c),1) AS tmean_c, ROUND(SUM(o.rain_mm),1) AS rain_mm, ROUND(SUM(o.et0_mm),1) AS et0_mm, ROUND(SUM(o.gdd),1) AS gdd, SUM(o.frost) AS frost_days
      FROM climate_observations o JOIN climate_stations s ON s.id = o.station_id WHERE (? IS NULL OR s.organization_id = ?) GROUP BY s.id, month ORDER BY s.name, month` },
  irrigation: { perm: 'reports.view', sql: `SELECT z.name AS zone, z.area_m2, s.start_date, s.end_date, s.interval_days, s.depth_mm, s.duration_min, s.source, s.status,
      ROUND(s.depth_mm / 1000 * z.area_m2, 2) AS volume_m3_per_event
      FROM irrigation_schedules s JOIN irrigation_zones z ON z.id = s.irrigation_zone_id WHERE (? IS NULL OR z.organization_id = ?) ORDER BY s.start_date DESC` },
  fertilizer: { perm: 'reports.view', sql: `SELECT p.name AS plan, c.common_name AS crop, p.method, p.status, fp.name AS product, n.planned_date, n.applied_date, n.quantity_kg,
      ROUND(n.quantity_kg * fp.n_pct / 100, 2) AS n_kg, ROUND(n.quantity_kg * fp.p2o5_pct / 100, 2) AS p2o5_kg, ROUND(n.quantity_kg * fp.k2o_pct / 100, 2) AS k2o_kg
      FROM nutrient_applications n JOIN fertilizer_plans p ON p.id = n.fertilizer_plan_id JOIN fertilizer_products fp ON fp.id = n.product_id
      JOIN crop_allocations a ON a.id = p.allocation_id JOIN crops c ON c.id = a.crop_id WHERE (? IS NULL OR p.organization_id = ?) ORDER BY p.id, n.planned_date` },
  greenhouse: { perm: 'reports.view', sql: `SELECT fm.name AS farm, g.name, g.structure_type, g.length_m, g.width_m, ROUND(g.length_m * g.width_m, 2) AS floor_area_m2, g.covering,
      (SELECT COUNT(*) FROM greenhouse_zones z WHERE z.greenhouse_id = g.id) AS zones
      FROM greenhouses g JOIN farms fm ON fm.id = g.farm_id WHERE (? IS NULL OR g.organization_id = ?) ORDER BY fm.name, g.name` },
  harvest: { perm: 'reports.view', sql: `SELECT c.common_name AS crop, f.name AS field, h.harvested_on, h.quantity_kg, h.grade, h.moisture_pct
      FROM harvest_records h JOIN crop_allocations a ON a.id = h.allocation_id JOIN crops c ON c.id = a.crop_id LEFT JOIN fields f ON f.id = a.field_id
     WHERE (? IS NULL OR a.organization_id = ?) ORDER BY h.harvested_on DESC` },
  economics: { perm: 'reports.view', sql: `SELECT fm.name AS farm, t.kind, t.category, t.on_date, t.amount, t.currency FROM (
      SELECT organization_id, farm_id, 'expense' AS kind, category, incurred_on AS on_date, -amount AS amount, currency FROM farm_expenses
      UNION ALL SELECT organization_id, farm_id, 'revenue', 'sales', received_on, amount, currency FROM farm_revenues) t
      JOIN farms fm ON fm.id = t.farm_id WHERE (? IS NULL OR t.organization_id = ?) ORDER BY t.on_date DESC` },
  rotation: { perm: 'reports.view', sql: `SELECT p.name AS plan, p.start_year, p.cycle_years, p.status, cy.sequence_no, cy.year_no, cy.season_name, c.common_name AS crop, ra.purpose
      FROM rotation_plans p JOIN rotation_cycles cy ON cy.rotation_plan_id = p.id LEFT JOIN rotation_assignments ra ON ra.rotation_cycle_id = cy.id
      LEFT JOIN crops c ON c.id = ra.crop_id WHERE (? IS NULL OR p.organization_id = ?) ORDER BY p.id, cy.sequence_no` },
  farm_performance: { perm: 'reports.view', sql: `SELECT fm.code, fm.name, fm.total_area_m2,
      (SELECT COUNT(*) FROM crop_allocations a WHERE a.farm_id = fm.id AND a.status <> 'cancelled') AS allocations,
      (SELECT COALESCE(SUM(a.allocated_area_m2),0) FROM crop_allocations a WHERE a.farm_id = fm.id AND a.status IN ('planned','approved','planted')) AS allocated_m2,
      (SELECT COALESCE(SUM(y.yield_kg),0) FROM yield_measurements y JOIN crop_allocations a ON a.id = y.allocation_id WHERE a.farm_id = fm.id) AS measured_yield_kg,
      (SELECT COALESCE(SUM(e.amount),0) FROM farm_expenses e WHERE e.farm_id = fm.id) AS expenses,
      (SELECT COALESCE(SUM(v.amount),0) FROM farm_revenues v WHERE v.farm_id = fm.id) AS revenues
      FROM farms fm WHERE (? IS NULL OR fm.organization_id = ?) ORDER BY fm.code` },
  organization: { perm: 'reports.view', sql: `SELECT o.code, o.name, b.code AS branch_code, b.name AS branch,
      (SELECT COUNT(*) FROM users u WHERE u.organization_id = o.id AND (b.id IS NULL OR u.branch_id = b.id)) AS users,
      (SELECT COUNT(*) FROM farms f WHERE f.organization_id = o.id) AS farms,
      (SELECT COALESCE(SUM(f.total_area_m2),0) FROM farms f WHERE f.organization_id = o.id) AS farm_area_m2,
      (SELECT COUNT(*) FROM audit_logs l WHERE l.organization_id = o.id AND l.created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)) AS activity_30d
      FROM organizations o LEFT JOIN organization_branches b ON b.organization_id = o.id WHERE (? IS NULL OR o.id = ?) ORDER BY o.name, b.name` },
  land_utilization: { perm: 'reports.view', sql: `SELECT fm.name AS farm, f.code AS field, f.name AS field_name, f.status, f.area_m2, f.usable_area_m2,
      COALESCE(SUM(CASE WHEN a.status IN ('planned','approved','planted') THEN a.allocated_area_m2 END), 0) AS allocated_m2,
      ROUND(100 * COALESCE(SUM(CASE WHEN a.status IN ('planned','approved','planted') THEN a.allocated_area_m2 END), 0) / NULLIF(COALESCE(f.usable_area_m2, f.area_m2), 0), 1) AS utilization_pct,
      COUNT(DISTINCT CASE WHEN a.status = 'harvested' THEN a.id END) AS past_crops,
      GROUP_CONCAT(DISTINCT CASE WHEN a.status IN ('planned','approved','planted') THEN c.common_name END ORDER BY c.common_name SEPARATOR ', ') AS current_crops
      FROM fields f JOIN farms fm ON fm.id = f.farm_id LEFT JOIN crop_allocations a ON a.field_id = f.id LEFT JOIN crops c ON c.id = a.crop_id
     WHERE (? IS NULL OR f.organization_id = ?) GROUP BY f.id ORDER BY fm.name, f.code` },
  land_parcels: { perm: 'reports.view', sql: `SELECT fm.name AS farm, p.parcel_number, p.land_use, p.ownership, p.area_m2, p.mean_elevation_m, p.mean_slope_pct, p.aspect_deg, p.suitability_class
      FROM land_parcels p JOIN farms fm ON fm.id = p.farm_id WHERE (? IS NULL OR p.organization_id = ?) ORDER BY fm.name, p.parcel_number` },
  intercropping: { perm: 'reports.view', sql: `SELECT s.name AS system_name, s.system_type, f.name AS field, s.strip_width_m, c.common_name AS crop, ic.role, ic.area_share_pct, ic.row_pattern, ic.sowing_offset_days
      FROM intercrop_systems s LEFT JOIN fields f ON f.id = s.field_id LEFT JOIN intercrop_combinations ic ON ic.intercrop_system_id = s.id LEFT JOIN crops c ON c.id = ic.crop_id
     WHERE (? IS NULL OR s.organization_id = ?) ORDER BY s.name, ic.role` },
  hydroponics: { perm: 'reports.view', sql: `SELECT fm.name AS farm, h.name, h.system_type, h.reservoir_volume_l, h.flow_rate_l_min, h.target_ph_min, h.target_ph_max, h.target_ec_min, h.target_ec_max,
      (SELECT COUNT(*) FROM hydroponic_channels ch WHERE ch.hydroponic_system_id = h.id) AS channels,
      (SELECT COALESCE(SUM(ch.plant_sites),0) FROM hydroponic_channels ch WHERE ch.hydroponic_system_id = h.id) AS plant_sites,
      (SELECT COUNT(*) FROM environment_records e WHERE e.subject_type = 'hydroponic_system' AND e.subject_id = h.id AND e.recorded_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)) AS readings_30d,
      (SELECT COUNT(*) FROM environment_records e WHERE e.subject_type = 'hydroponic_system' AND e.subject_id = h.id AND e.recorded_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
          AND e.out_of_range IS NOT NULL AND e.out_of_range <> '[]') AS flagged_30d
      FROM hydroponic_systems h JOIN farms fm ON fm.id = h.farm_id WHERE (? IS NULL OR h.organization_id = ?) ORDER BY fm.name, h.name` },
  vertical_farming: { perm: 'reports.view', sql: `SELECT fm.name AS farm, v.name, v.length_m, v.width_m, v.height_m, ROUND(v.length_m * v.width_m, 2) AS floor_area_m2,
      COUNT(DISTINCT r.id) AS racks, COUNT(sh.id) AS shelves, ROUND(COALESCE(SUM(sh.growing_area_m2),0), 2) AS growing_area_m2,
      ROUND(COALESCE(SUM(sh.growing_area_m2),0) / NULLIF(v.length_m * v.width_m, 0), 2) AS area_multiplier,
      ROUND(COALESCE(SUM(sh.growing_area_m2 * sh.plants_per_m2),0)) AS plant_capacity
      FROM vertical_facilities v JOIN farms fm ON fm.id = v.farm_id LEFT JOIN vertical_racks r ON r.vertical_facility_id = v.id LEFT JOIN vertical_shelves sh ON sh.vertical_rack_id = r.id
     WHERE (? IS NULL OR v.organization_id = ?) GROUP BY v.id ORDER BY fm.name, v.name` },
  production: { perm: 'reports.view', sql: `SELECT c.common_name AS crop, fm.name AS farm, f.name AS field, a.allocated_area_m2, a.planting_date, a.status,
      (SELECT COALESCE(SUM(h.quantity_kg),0) FROM harvest_records h WHERE h.allocation_id = a.id) AS harvested_kg,
      ROUND((SELECT COALESCE(SUM(h.quantity_kg),0) FROM harvest_records h WHERE h.allocation_id = a.id) / NULLIF(a.allocated_area_m2, 0) * 10, 3) AS harvested_t_ha,
      ROUND(a.allocated_area_m2 / 10000 * v.potential_yield_t_ha, 3) AS variety_potential_t,
      (SELECT GROUP_CONCAT(b.batch_code SEPARATOR ', ') FROM production_batches b WHERE b.allocation_id = a.id) AS batches,
      (SELECT COALESCE(SUM(b.units_produced),0) FROM production_batches b WHERE b.allocation_id = a.id) AS batch_units
      FROM crop_allocations a JOIN crops c ON c.id = a.crop_id JOIN farms fm ON fm.id = a.farm_id LEFT JOIN fields f ON f.id = a.field_id LEFT JOIN crop_varieties v ON v.id = a.variety_id
     WHERE (? IS NULL OR a.organization_id = ?) AND a.status <> 'cancelled' ORDER BY a.planting_date DESC` },
  costs: { perm: 'reports.view', sql: `SELECT fm.name AS farm, YEAR(e.incurred_on) AS year, e.category, e.currency, COUNT(*) AS entries, ROUND(SUM(e.amount), 2) AS amount
      FROM farm_expenses e JOIN farms fm ON fm.id = e.farm_id WHERE (? IS NULL OR e.organization_id = ?) GROUP BY fm.id, year, e.category, e.currency ORDER BY fm.name, year DESC, amount DESC` },
  ai_recommendations: { perm: 'reports.view', sql: `SELECT recommendation_uid, task, model_code, model_version, confidence, approval_status, created_at, reviewed_at
      FROM ai_recommendations WHERE (? IS NULL OR organization_id = ?) ORDER BY id DESC` },
};

r.get('/reports', requirePermission('reports.view'), (_req, res) => res.json({ data: Object.keys(REPORTS) }));

r.get('/reports/:type.:format(csv|xlsx)', requirePermission('reports.export'), ah(async (req, res) => {
  const rep = REPORTS[req.params.type];
  if (!rep) throw badRequest('unknown report');
  const format = req.params.format;
  const org = orgScope(req);
  const rows = await db.query<any[]>(rep.sql, [org, org]);
  await audit(req, 'export', 'report', req.params.type, { after: { rows: rows.length, format } });
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.type}.${format}"`);
  if (format === 'xlsx') {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(toXlsx([{ name: req.params.type.slice(0, 31), rows }]));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.send(toCsv(rows));
}));

/** JSON rows for the on-screen / printable (PDF) report view. */
r.get('/reports/:type', requirePermission('reports.view'), ah(async (req, res) => {
  const rep = REPORTS[req.params.type];
  if (!rep) throw badRequest('unknown report');
  const org = orgScope(req);
  const rows = await db.query<any[]>(rep.sql + ' LIMIT 5000', [org, org]);
  res.json({ data: rows });
}));

export function toCsv(rows: any[]): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v: any) => {
    if (v == null) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

r.get('/backups', requirePermission('settings.manage_settings'), ah(async (_req, res) => {
  const dir = path.join(config.storageDir, 'backups');
  res.json({ data: { directory: dir, backups: listBackups(dir), note: 'Created by scripts/backup.ps1 (mysqldump + storage archives + SHA-256 manifest, optional 7-Zip AES). Restore with scripts/restore.ps1.' } });
}));

/**
 * Status bar for every signed-in user: is the database answering, is the local AI service answering, when was the
 * last backup made. Only states and times: no paths, hosts or credentials. Cheap enough to poll every minute.
 */
const APP_VERSION = (() => { // backend/package.json, found from src/ (tests) or dist/backend/src/ (build)
  for (let d = __dirname, i = 0; i < 6; i++, d = path.dirname(d)) {
    try { const pj = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); if (pj.name === 'clis-backend') return String(pj.version); } catch (e) { /* keep looking */ }
  }
  return null;
})();
r.get('/system/status', ah(async (_req, res) => {
  let database: any;
  try { const v = await one<any>(db, 'SELECT VERSION() AS v'); database = { status: 'connected', version: v ? String(v.v) : null }; } catch (e) { database = { status: 'unavailable' }; }
  let ai: any;
  try { const h = await callAi('/health', undefined, 2000); ai = { status: h && h.status === 'ok' ? 'running' : 'degraded', python: h && h.python ? h.python : null }; } catch (e) { ai = { status: 'unavailable' }; }
  const dir = path.join(config.storageDir, 'backups');
  let lastBackup: string | null = null;
  try {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{8}-\d{6}(\.7z)?$/.test(f)).sort() : [];
    const n = names.length ? names[names.length - 1] : null;
    if (n) lastBackup = `${n.slice(0, 4)}-${n.slice(4, 6)}-${n.slice(6, 8)} ${n.slice(9, 11)}:${n.slice(11, 13)}`;
  } catch (e) { lastBackup = null; }
  res.json({ data: { api: { status: 'online', version: APP_VERSION }, database, ai, last_backup: lastBackup, checked_at: new Date().toISOString() } });
}));

/** scripts/backup.ps1 writes <dir>/<yyyyMMdd-HHmmss>/ (plain) or <dir>/<stamp>.7z (encrypted); newest first. */
export function listBackups(dir: string) {
  const sizeOf = (p: string): number => {
    const st = fs.statSync(p);
    return st.isDirectory() ? fs.readdirSync(p).reduce((s, f) => s + sizeOf(path.join(p, f)), 0) : st.size;
  };
  const backups = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{8}-\d{6}(\.7z)?$/.test(f)).map((f) => {
    const full = path.join(dir, f);
    const st = fs.statSync(full);
    const encrypted = f.endsWith('.7z');
    const contents = !encrypted && st.isDirectory() ? fs.readdirSync(full).sort() : [];
    return { name: f, encrypted, bytes: sizeOf(full), modified: st.mtime, contents,
      has_database: encrypted ? null : contents.indexOf('clis_database.sql') >= 0, has_manifest: encrypted ? null : contents.indexOf('SHA256SUMS.txt') >= 0 };
  }).sort((a, b) => (a.name < b.name ? 1 : -1)) : [];
  return backups;
}

export default r;
