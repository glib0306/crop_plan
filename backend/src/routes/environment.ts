/**
 * Growing-environment and water-quality records (FR-013 environment records, FR-014 pH/EC,
 * FR-015 water quality, FR-016 nutrient distribution). Readings are checked against
 * targets and flagged; the system never operates equipment.
 */
import { Request, Router } from 'express';
import { db } from '../db';
import { ah, badRequest, idParam, notFound, validate } from '../http';
import { checkReading, limitsFor } from '../lib/environment';
import { audit } from '../middleware/audit';
import { hasPermission } from '../middleware/auth';
import { forbidden } from '../http';
import { getScoped } from './crud';

const SUBJECTS: Record<string, { table: string; module: string; entity: string }> = {
  greenhouse: { table: 'greenhouses', module: 'greenhouses', entity: 'greenhouse' },
  hydroponic_system: { table: 'hydroponic_systems', module: 'hydroponics', entity: 'hydroponic system' },
  aquaponic_system: { table: 'aquaponic_systems', module: 'aquaponics', entity: 'aquaponic system' },
  vertical_facility: { table: 'vertical_facilities', module: 'vertical', entity: 'vertical farm' },
  environmental_zone: { table: 'environmental_zones', module: 'greenhouses', entity: 'environmental zone' },
};

const FIELDS: Record<string, [number, number]> = {
  air_temp_c: [-30, 60], rh_pct: [0, 100], co2_ppm: [0, 10000], ppfd_umol_m2_s: [0, 3000], water_temp_c: [0, 45],
  ph: [0, 14], ec_ms_cm: [0, 20], do_mg_l: [0, 30], tan_mg_l: [0, 100], nitrite_mg_l: [0, 100], nitrate_mg_l: [0, 2000],
};
const SCHEMA: any = { recorded_at: { type: 'string', required: true, pattern: /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/ }, notes: { type: 'string', maxLength: 2000 } };
for (const [k, [lo, hi]] of Object.entries(FIELDS)) SCHEMA[k] = { type: 'number', min: lo, max: hi };

async function subjectOf(req: Request, type: unknown, id: unknown, action: 'view' | 'create' | 'delete') {
  const s = SUBJECTS[String(type)];
  if (!s) throw badRequest(`subject_type must be one of ${Object.keys(SUBJECTS).join(', ')}`);
  if (!hasPermission(req.user, `${s.module}.${action}`)) throw forbidden(`needs ${s.module}.${action}`);
  const sid = Number(id);
  if (!Number.isInteger(sid) || sid < 1) throw badRequest('subject_id is required');
  return { def: s, row: await getScoped(req, s.table, sid, s.entity) };
}

const r = Router();

r.get('/', ah(async (req, res) => {
  const { row } = await subjectOf(req, req.query.subject_type, req.query.subject_id, 'view');
  const rows = await db.query<any[]>(`SELECT * FROM environment_records WHERE subject_type = ? AND subject_id = ? ORDER BY recorded_at DESC LIMIT 1000`,
    [req.query.subject_type, row.id]);
  res.json({ data: rows.map((x) => ({ ...x, out_of_range: x.out_of_range ? JSON.parse(x.out_of_range) : [] })) });
}));

r.get('/limits', ah(async (req, res) => {
  const { row } = await subjectOf(req, req.query.subject_type, req.query.subject_id, 'view');
  res.json({ data: limitsFor(String(req.query.subject_type), row) });
}));

/** Daily min / mean / max per parameter and the number of flagged readings (last N days). */
r.get('/summary', ah(async (req, res) => {
  const { row } = await subjectOf(req, req.query.subject_type, req.query.subject_id, 'view');
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const cols = Object.keys(FIELDS);
  const rows = await db.query<any[]>(
    `SELECT DATE(recorded_at) AS day, COUNT(*) AS readings, SUM(out_of_range IS NOT NULL AND out_of_range <> '[]') AS flagged,
            ${cols.map((c) => `MIN(${c}) AS ${c}_min, ROUND(AVG(${c}), 3) AS ${c}_mean, MAX(${c}) AS ${c}_max`).join(', ')}
       FROM environment_records WHERE subject_type = ? AND subject_id = ? AND recorded_at >= DATE_SUB(UTC_DATE(), INTERVAL ? DAY)
      GROUP BY DATE(recorded_at) ORDER BY day`, [req.query.subject_type, row.id, days]);
  // drop parameters that were never recorded
  const used = cols.filter((c) => rows.some((x) => x[`${c}_mean`] != null));
  res.json({ data: { days, parameters: used, daily: rows.map((x) => {
    const o: any = { day: x.day, readings: Number(x.readings), flagged: Number(x.flagged) };
    for (const c of used) o[c] = { min: x[`${c}_min`], mean: x[`${c}_mean`], max: x[`${c}_max`] };
    return o;
  }), limits: limitsFor(String(req.query.subject_type), row) } });
}));

r.post('/', ah(async (req, res) => {
  const { def, row } = await subjectOf(req, req.body && req.body.subject_type, req.body && req.body.subject_id, 'create');
  const d = validate<any>(req.body, SCHEMA);
  if (!Object.keys(FIELDS).some((k) => d[k] != null)) throw badRequest('enter at least one measurement');
  const at = d.recorded_at.length === 10 ? `${d.recorded_at} 00:00:00` : d.recorded_at.replace('T', ' ') + (d.recorded_at.length === 16 ? ':00' : '');
  if (new Date(at.replace(' ', 'T') + 'Z').getTime() > Date.now() + 36 * 3600 * 1000) throw badRequest('recorded_at is in the future');
  const lim = limitsFor(String(req.body.subject_type), row);
  const flags = checkReading(d, lim.limits);
  const cols = Object.keys(FIELDS).filter((k) => d[k] != null);
  const ins = await db.query<any>(
    `INSERT INTO environment_records (organization_id, subject_type, subject_id, recorded_at, ${cols.join(', ')}, out_of_range, notes, created_by)
     VALUES (?, ?, ?, ?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`,
    [row.organization_id, req.body.subject_type, row.id, at, ...cols.map((k) => d[k]), flags.length ? JSON.stringify(flags) : null, d.notes || null, req.user!.id]);
  await audit(req, 'create', 'environment_record', ins.insertId, { after: { subject: `${def.entity} ${row.id}`, ...d }, orgId: row.organization_id });
  res.status(201).json({ data: { id: ins.insertId, out_of_range: flags, limits_source: lim.source } });
}));

r.delete('/:id', ah(async (req, res) => {
  const id = idParam(req);
  const rec = (await db.query<any[]>('SELECT * FROM environment_records WHERE id = ?', [id]))[0];
  if (!rec) throw notFound('environment record');
  await subjectOf(req, rec.subject_type, rec.subject_id, 'delete'); // checks organisation and permission
  await db.query('DELETE FROM environment_records WHERE id = ?', [id]);
  await audit(req, 'delete', 'environment_record', id, { before: rec, orgId: rec.organization_id });
  res.status(204).end();
}));

export default r;
