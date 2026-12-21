/**
 * FR-020 irrigation infrastructure design: water sources, network hydraulics, and the
 * zone's network saved as a versioned layout (same approval workflow as layouts).
 * Pipes, valves and emitters are mirrored into their SRS tables for reporting.
 * Designs are plans only; CLIS never operates pumps or valves.
 */
import { Router } from 'express';
import { emptyLayout, heightAt, LayoutDocument } from '../../../shared/layout';
import { analyzeNetwork, IrrigationNetwork, pipeLength } from '../../../shared/network';
import { db, one, transaction } from '../db';
import { ah, badRequest, idParam, validate, queryId } from '../http';
import { audit } from '../middleware/audit';
import { hasPermission, requirePermission } from '../middleware/auth';
import { forbidden, notFound } from '../http';
import { checkPump } from '../lib/pumpCheck';
import { crudRouter, getScoped } from './crud';
import { checkDocument, saveVersion } from './layouts';

const r = Router();
const LAYOUT_TYPE = 'irrigation_network';

r.use('/water-sources', crudRouter({
  table: 'water_sources', entity: 'water_source', module: 'irrigation', filters: ['farm_id', 'source_type'], orderBy: 't.name', parents: { farm_id: 'farms' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, name: { type: 'string', required: true },
    source_type: { type: 'string', required: true, enum: ['well', 'borehole', 'river', 'pond', 'tank', 'municipal', 'rainwater'] },
    capacity_m3: { type: 'number', min: 0 }, max_flow_m3_h: { type: 'number', min: 0 }, ec_ds_m: { type: 'number', min: 0, max: 50 },
    latitude: { type: 'number', min: -90, max: 90 }, longitude: { type: 'number', min: -180, max: 180 } },
}));

/** Pump records (documented extra table; equipment data only, never controlled). */
r.use('/pumps', crudRouter({
  table: 'pumps', entity: 'pump', module: 'irrigation', filters: ['farm_id', 'water_source_id', 'irrigation_zone_id'], orderBy: 't.name',
  parents: { farm_id: 'farms', water_source_id: 'water_sources', irrigation_zone_id: 'irrigation_zones' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, water_source_id: { type: 'integer', min: 1 }, irrigation_zone_id: { type: 'integer', min: 1 },
    name: { type: 'string', required: true }, pump_type: { type: 'string', required: true, enum: ['centrifugal', 'submersible', 'turbine', 'booster', 'solar', 'other'] },
    make: { type: 'string' }, model: { type: 'string' }, rated_flow_m3_h: { type: 'number', min: 0, max: 100000 }, rated_head_m: { type: 'number', min: 0, max: 2000 },
    power_kw: { type: 'number', min: 0, max: 10000 }, efficiency_pct: { type: 'number', min: 1, max: 100 }, installed_on: { type: 'date' }, notes: { type: 'string', maxLength: 2000 } },
  prepare: async (d, _req, before) => {
    const farm = d.farm_id !== undefined ? d.farm_id : before && before.farm_id;
    for (const [col, table] of [['water_source_id', 'water_sources'], ['irrigation_zone_id', 'irrigation_zones']]) {
      if (d[col] && !(await one(db, `SELECT id FROM ${table} WHERE id = ? AND farm_id = ?`, [d[col], farm]))) throw badRequest(`${col.replace('_id', '').replace('_', ' ')} is on another farm`);
    }
    return d;
  },
}));

/** Schedule status: draft -> approved (needs irrigation.approve) -> archived; drafts may be archived. Plans only. */
const SCHEDULE_NEXT: Record<string, string[]> = { draft: ['approved', 'archived'], approved: ['archived'], archived: [] };
r.put('/schedules/:id/status', requirePermission('irrigation.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const sc = await one<any>(db, 'SELECT * FROM irrigation_schedules WHERE id = ?', [id]);
  if (!sc) throw notFound('irrigation schedule');
  const zone = await getScoped(req, 'irrigation_zones', sc.irrigation_zone_id, 'irrigation schedule');
  const d = validate<any>(req.body, { status: { type: 'string', required: true, enum: ['approved', 'archived'] } });
  if (SCHEDULE_NEXT[sc.status].indexOf(d.status) < 0) throw badRequest(`cannot change a ${sc.status} schedule to ${d.status}`);
  if (d.status === 'approved' && !hasPermission(req.user, 'irrigation.approve')) throw forbidden('needs irrigation.approve');
  await db.query('UPDATE irrigation_schedules SET status = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [d.status, id]);
  await audit(req, d.status === 'approved' ? 'approve' : 'archive', 'irrigation_schedule', id, { before: { status: sc.status }, after: d, orgId: zone.organization_id });
  res.json({ data: { id, status: d.status, note: 'Approval records the plan; CLIS never operates irrigation equipment.' } });
}));
r.delete('/schedules/:id', requirePermission('irrigation.delete'), ah(async (req, res) => {
  const id = idParam(req);
  const sc = await one<any>(db, 'SELECT * FROM irrigation_schedules WHERE id = ?', [id]);
  if (!sc) throw notFound('irrigation schedule');
  const zone = await getScoped(req, 'irrigation_zones', sc.irrigation_zone_id, 'irrigation schedule');
  if (sc.status === 'approved') throw badRequest('approved schedules are kept for the record: archive it instead');
  await db.query('DELETE FROM irrigation_schedules WHERE id = ?', [id]);
  await audit(req, 'delete', 'irrigation_schedule', id, { before: sc, orgId: zone.organization_id });
  res.status(204).end();
}));

function cleanNetwork(n: any): IrrigationNetwork {
  if (!n || !Array.isArray(n.nodes) || !Array.isArray(n.pipes)) throw badRequest('network must have nodes and pipes arrays');
  if (n.nodes.length > 5000 || n.pipes.length > 5000) throw badRequest('at most 5000 nodes and 5000 pipes');
  const num = (v: any) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const str = (v: any, max = 64) => (v == null ? undefined : String(v).slice(0, max));
  const nodes = n.nodes.map((x: any) => {
    if (!['source', 'junction', 'valve', 'outlet'].includes(x.kind)) throw badRequest(`node ${x.id}: unknown kind ${x.kind}`);
    if (!isFinite(Number(x.x)) || !isFinite(Number(x.y))) throw badRequest(`node ${x.id}: x and y are required`);
    return { id: str(x.id)!, kind: x.kind, x: Number(x.x), y: Number(x.y), z: num(x.z), label: str(x.label, 120), supply_head_m: num(x.supply_head_m),
      flow_l_h: num(x.flow_l_h), emitter_type: str(x.emitter_type), min_pressure_bar: num(x.min_pressure_bar), valve_k: num(x.valve_k) };
  });
  const pipes = n.pipes.map((p: any) => {
    if (!['main', 'sub_main', 'manifold', 'lateral'].includes(p.role)) throw badRequest(`pipe ${p.id}: unknown role ${p.role}`);
    const d = Number(p.inner_diameter_mm);
    if (!(d > 0 && d <= 2000)) throw badRequest(`pipe ${p.id}: inner diameter must be 0-2000 mm`);
    const c = num(p.c);
    if (c != null && !(c >= 60 && c <= 160)) throw badRequest(`pipe ${p.id}: Hazen-Williams C must be 60-160`);
    return { id: str(p.id)!, from: str(p.from)!, to: str(p.to)!, role: p.role, inner_diameter_mm: d, c, length_m: num(p.length_m), material: str(p.material),
      outlets: num(p.outlets), outlet_flow_l_h: num(p.outlet_flow_l_h) };
  });
  return { zone_id: num(n.zone_id), nodes, pipes, minor_loss_pct: num(n.minor_loss_pct), max_velocity_m_s: num(n.max_velocity_m_s), pump_efficiency_pct: num(n.pump_efficiency_pct) };
}

/** Stateless analysis for the designer (terrain optional, for node elevations). */
r.post('/network/analyze', requirePermission('irrigation.view'), (req, res) => {
  const net = cleanNetwork(req.body && req.body.network);
  const t = req.body && req.body.terrain;
  res.json({ data: analyzeNetwork(net, t ? (x, y) => heightAt(t, x, y) : undefined) });
});

async function findNetworkLayout(zone: any) {
  const rows = await db.query<any[]>(`SELECT l.id, l.status, v.version_no, v.document FROM layouts l JOIN layout_versions v ON v.id = l.current_version_id
                                       WHERE l.layout_type = ? AND l.farm_id = ? ORDER BY l.id DESC`, [LAYOUT_TYPE, zone.farm_id]);
  for (const row of rows) {
    const doc = JSON.parse(row.document);
    if (doc.network && Number(doc.network.zone_id) === zone.id) return { id: row.id as number, status: row.status, version_no: row.version_no, document: doc as LayoutDocument };
  }
  return null;
}

r.get('/zones/:id/network', requirePermission('irrigation.view'), ah(async (req, res) => {
  const zone = await getScoped(req, 'irrigation_zones', idParam(req), 'irrigation zone');
  const found = await findNetworkLayout(zone);
  const source = zone.water_source_id ? await one<any>(db, 'SELECT * FROM water_sources WHERE id = ?', [zone.water_source_id]) : null;
  res.json({ data: { zone, water_source: source, layout: found ? { id: found.id, status: found.status, version_no: found.version_no } : null, document: found ? found.document : null,
    analysis: found && found.document.network ? analyzeNetwork(found.document.network, (x, y) => heightAt(found.document.terrain, x, y)) : null } });
}));

/**
 * Save the zone's network as a new layout version. The first save may copy a base layout
 * (field outline, beds, terrain) so pipes are drawn over the real field.
 */
r.post('/zones/:id/network', requirePermission('irrigation.edit'), ah(async (req, res) => {
  const zone = await getScoped(req, 'irrigation_zones', idParam(req), 'irrigation zone');
  const d = validate<any>(req.body, { network: { type: 'object', required: true }, base_layout_id: { type: 'integer', min: 1 }, comment: { type: 'string', maxLength: 500 } });
  const net = cleanNetwork({ ...d.network, zone_id: zone.id });
  const existing = await findNetworkLayout(zone);
  let doc: LayoutDocument;
  if (existing) doc = { ...existing.document, network: net };
  else if (d.base_layout_id) {
    const base = await getScoped(req, 'layouts', d.base_layout_id, 'layout');
    if (base.farm_id !== zone.farm_id) throw badRequest('the base layout belongs to another farm');
    const v = await one<any>(db, 'SELECT document FROM layout_versions WHERE id = ?', [base.current_version_id]);
    doc = { ...(v ? JSON.parse(v.document) : emptyLayout()), network: net };
  } else {
    const xs = net.nodes.map((n) => n.x), ys = net.nodes.map((n) => n.y);
    doc = { ...emptyLayout(Math.max(20, Math.ceil(Math.max(0, ...xs) + 5)), Math.max(20, Math.ceil(Math.max(0, ...ys) + 5))), network: net };
  }
  checkDocument(doc);
  const elevation = (x: number, y: number) => heightAt(doc.terrain, x, y);
  const analysis = analyzeNetwork(net, elevation);
  const source = zone.water_source_id ? await one<any>(db, 'SELECT * FROM water_sources WHERE id = ?', [zone.water_source_id]) : null;
  const warnings: string[] = [];
  if (source && source.max_flow_m3_h != null && analysis.summary && analysis.summary.total_flow_m3_h > Number(source.max_flow_m3_h)) {
    warnings.push(`design flow ${analysis.summary.total_flow_m3_h} m³/h exceeds the water source's ${Number(source.max_flow_m3_h)} m³/h; split the zone into shifts`);
  }
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  // local metres -> lon/lat when the layout is georeferenced (equirectangular about the origin; fine at field scale)
  const geo = (x: number, y: number) => doc.origin ? [doc.origin[0] + x / (111320 * Math.cos((doc.origin[1] * Math.PI) / 180)), doc.origin[1] + y / 110574] : null;

  const result = await transaction(async (q) => {
    let layoutId: number;
    if (existing) {
      layoutId = existing.id;
      if (existing.status === 'approved' || existing.status === 'published') await q.query("UPDATE layouts SET status = 'draft', updated_at = UTC_TIMESTAMP() WHERE id = ?", [layoutId]);
    } else {
      const l = await q.query<any>(`INSERT INTO layouts (organization_id, farm_id, field_id, name, layout_type, status, created_by) VALUES (?,?,?,?,?, 'draft', ?)`,
        [zone.organization_id, zone.farm_id, zone.field_id, `Irrigation network – ${zone.name}`.slice(0, 191), LAYOUT_TYPE, req.user!.id]);
      layoutId = l.insertId;
    }
    const version = await saveVersion(q, layoutId, doc, d.comment || 'irrigation network', req.user!.id);
    // mirror into the SRS tables (the layout document stays authoritative)
    await q.query('DELETE FROM irrigation_pipes WHERE irrigation_zone_id = ?', [zone.id]);
    await q.query('DELETE FROM irrigation_valves WHERE irrigation_zone_id = ?', [zone.id]);
    await q.query('DELETE FROM irrigation_emitters WHERE irrigation_zone_id = ?', [zone.id]);
    for (const p of net.pipes) {
      const a = nodes.get(p.from), b = nodes.get(p.to);
      if (!a || !b) continue;
      const ga = geo(a.x, a.y), gb = geo(b.x, b.y);
      const feature = { type: 'Feature', geometry: ga && gb ? { type: 'LineString', coordinates: [ga, gb] } : null, properties: { id: p.id, from: p.from, to: p.to, local_m: [[a.x, a.y], [b.x, b.y]] } };
      await q.query(`INSERT INTO irrigation_pipes (irrigation_zone_id, pipe_role, material, inner_diameter_mm, length_m, hazen_williams_c, geojson, created_by) VALUES (?,?,?,?,?,?,?,?)`,
        [zone.id, p.role, p.material || null, p.inner_diameter_mm, Math.round(pipeLength(p, a, b) * 100) / 100, p.c || 140, JSON.stringify(feature), req.user!.id]);
    }
    for (const n of net.nodes.filter((x) => x.kind === 'valve')) {
      const g = geo(n.x, n.y);
      await q.query('INSERT INTO irrigation_valves (irrigation_zone_id, code, valve_type, latitude, longitude, created_by) VALUES (?,?,?,?,?,?)',
        [zone.id, (n.label || n.id).slice(0, 64), n.valve_k != null ? `K=${n.valve_k}` : null, g ? g[1] : null, g ? g[0] : null, req.user!.id]);
    }
    const groups = new Map<string, { flow: number; pressure: number | undefined; count: number }>();
    for (const n of net.nodes.filter((x) => x.kind === 'outlet')) {
      const k = `${n.emitter_type || 'outlet'}|${n.flow_l_h}|${n.min_pressure_bar ?? ''}`;
      const gr = groups.get(k) || { flow: Number(n.flow_l_h), pressure: n.min_pressure_bar, count: 0 };
      gr.count++; groups.set(k, gr);
    }
    for (const [k, gr] of groups) {
      await q.query('INSERT INTO irrigation_emitters (irrigation_zone_id, emitter_type, flow_l_h, pressure_bar, count, created_by) VALUES (?,?,?,?,?,?)',
        [zone.id, k.split('|')[0].slice(0, 64), gr.flow, gr.pressure ?? null, gr.count, req.user!.id]);
    }
    await audit(req, 'save_network', 'irrigation_zone', zone.id, { after: { layout_id: layoutId, version, nodes: net.nodes.length, pipes: net.pipes.length, valid: analysis.valid }, orgId: zone.organization_id }, q);
    return { layout_id: layoutId, version_no: version };
  });
  res.status(201).json({ data: { ...result, analysis, warnings } });
}));

/** Screening check of a recorded pump against the zone network's duty point. */
r.get('/zones/:id/pump-check', requirePermission('irrigation.view'), ah(async (req, res) => {
  const zone = await getScoped(req, 'irrigation_zones', idParam(req), 'irrigation zone');
  const pump = await getScoped(req, 'pumps', queryId(req, 'pump_id') || 0, 'pump');
  if (pump.farm_id !== zone.farm_id) throw badRequest('the pump is on another farm');
  const found = await findNetworkLayout(zone);
  if (!found || !found.document.network) throw badRequest('save a network for this zone first');
  const a = analyzeNetwork(found.document.network, (x, y) => heightAt(found.document.terrain, x, y));
  if (!a.summary) throw badRequest('the saved network cannot be analysed: ' + a.issues.map((i) => i.message).join('; '));
  if (!a.summary.pump) return res.json({ data: { adequate: null, notes: ['the network source has a supply pressure, so no pump duty is computed'], duty: null } });
  const duty = { flow_m3_h: a.summary.pump.flow_m3_h, required_head_m: a.summary.pump.required_head_m, shaft_power_kw: a.summary.pump.shaft_power_kw };
  const num = (v: any) => (v == null ? null : Number(v));
  res.json({ data: { duty, pump: { id: pump.id, name: pump.name, rated_flow_m3_h: num(pump.rated_flow_m3_h), rated_head_m: num(pump.rated_head_m), power_kw: num(pump.power_kw) },
    ...checkPump({ rated_flow_m3_h: num(pump.rated_flow_m3_h), rated_head_m: num(pump.rated_head_m), power_kw: num(pump.power_kw), efficiency_pct: num(pump.efficiency_pct) }, duty) } });
}));

r.get('/zones/:id/infrastructure', requirePermission('irrigation.view'), ah(async (req, res) => {
  const zone = await getScoped(req, 'irrigation_zones', idParam(req), 'irrigation zone');
  const [pipes, valves, emitters] = await Promise.all([
    db.query('SELECT id, pipe_role, material, inner_diameter_mm, length_m, hazen_williams_c FROM irrigation_pipes WHERE irrigation_zone_id = ? ORDER BY pipe_role, id', [zone.id]),
    db.query('SELECT * FROM irrigation_valves WHERE irrigation_zone_id = ? ORDER BY code', [zone.id]),
    db.query('SELECT * FROM irrigation_emitters WHERE irrigation_zone_id = ?', [zone.id]),
  ]);
  res.json({ data: { pipes, valves, emitters } });
}));

export default r;
