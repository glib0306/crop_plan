import * as crypto from 'crypto';
import { Router } from 'express';
import { emptyLayout, generatePlantRows, LayoutDocument, layoutStatistics, validateLayout } from '../../../shared/layout';
import { db, one, transaction } from '../db';
import { ah, badRequest, forbidden, idParam, notFound, pagination, validate, queryId } from '../http';
import { toLocalMetres } from '../lib/geo';
import { audit } from '../middleware/audit';
import { hasPermission, requirePermission, scopeSql } from '../middleware/auth';
import { getScoped } from './crud';

const r = Router();
const MAX_OBJECTS = 20000;

async function getLayout(req: any, id: number) {
  const layout = await getScoped(req, 'layouts', id, 'layout');
  const v = await one<any>(db, 'SELECT * FROM layout_versions WHERE layout_id = ? ORDER BY version_no DESC LIMIT 1', [id]);
  return { layout, version: v, document: v ? (JSON.parse(v.document) as LayoutDocument) : null };
}

export function checkDocument(doc: any): LayoutDocument {
  if (!doc || typeof doc !== 'object' || doc.schema !== 'clis.layout/1' || !doc.field || !Array.isArray(doc.objects)) {
    throw badRequest('document must be a clis.layout/1 layout document');
  }
  if (doc.objects.length > MAX_OBJECTS) throw badRequest(`too many objects (max ${MAX_OBJECTS})`);
  if (doc.terrain !== undefined && doc.terrain !== null) {
    const t = doc.terrain;
    const ok = t && Number.isInteger(t.nx) && Number.isInteger(t.ny) && t.nx >= 2 && t.ny >= 2 && t.nx <= 256 && t.ny <= 256 && t.cell > 0
      && Array.isArray(t.z) && t.z.length === t.nx * t.ny && t.z.every((v: any) => typeof v === 'number' && isFinite(v) && Math.abs(v) < 10000);
    if (!ok) throw badRequest('terrain must be {nx, ny (2-256), cell > 0, z: nx*ny finite heights in metres}');
  }
  if (doc.network !== undefined && doc.network !== null) {
    const n = doc.network;
    if (!n || !Array.isArray(n.nodes) || !Array.isArray(n.pipes) || n.nodes.length > 5000 || n.pipes.length > 5000) {
      throw badRequest('network must be {nodes: [...], pipes: [...]} with at most 5000 of each');
    }
  }
  return doc;
}

r.get('/', requirePermission('layouts.view'), ah(async (req, res) => {
  const { limit, offset, page } = pagination(req);
  const s = scopeSql(req, 'l');
  const farm = queryId(req, 'farm_id');
  const rows = await db.query(
    `SELECT l.*, f.name AS farm_name, fl.name AS field_name,
            (SELECT MAX(version_no) FROM layout_versions v WHERE v.layout_id = l.id) AS latest_version
       FROM layouts l JOIN farms f ON f.id = l.farm_id LEFT JOIN fields fl ON fl.id = l.field_id
      WHERE ${s.sql} AND (? IS NULL OR l.farm_id = ?) ORDER BY l.updated_at DESC, l.id DESC LIMIT ? OFFSET ?`,
    [...s.params, farm, farm, limit, offset]);
  res.json({ data: rows, page, limit });
}));

r.post('/', requirePermission('layouts.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    farm_id: { type: 'integer', required: true, min: 1 }, field_id: { type: 'integer', min: 1 },
    name: { type: 'string', required: true }, layout_type: { type: 'string', maxLength: 64 },
    document: { type: 'object' },
  });
  const farm = await getScoped(req, 'farms', d.farm_id, 'farm');
  let doc: LayoutDocument = d.document ? checkDocument(d.document) : emptyLayout();
  if (d.field_id) {
    const field = await one<any>(db, 'SELECT * FROM fields WHERE id = ? AND farm_id = ?', [d.field_id, farm.id]);
    if (!field) throw badRequest('field_id is not part of this farm');
    if (!d.document && field.area_m2) {
      const side = Math.round(Math.sqrt(Number(field.area_m2)));
      doc = emptyLayout(side, side);
    }
  }
  const id = await transaction(async (q) => {
    const ins = await q.query<any>(`INSERT INTO layouts (organization_id, farm_id, field_id, name, layout_type, status, created_by)
                                    VALUES (?, ?, ?, ?, ?, 'draft', ?)`, [farm.organization_id, farm.id, d.field_id || null, d.name, d.layout_type || 'field', req.user!.id]);
    await saveVersion(q, ins.insertId, doc, 'initial version', req.user!.id);
    await audit(req, 'create', 'layout', ins.insertId, { after: { name: d.name, farm_id: farm.id }, orgId: farm.organization_id }, q);
    return ins.insertId;
  });
  res.status(201).json({ data: await getLayout(req, id) });
}));

r.get('/:id', requirePermission('layouts.view'), ah(async (req, res) => {
  const out = await getLayout(req, idParam(req));
  res.json({ data: { ...out, statistics: out.document ? layoutStatistics(out.document) : null } });
}));

r.get('/:id/versions', requirePermission('layouts.view'), ah(async (req, res) => {
  const layout = await getScoped(req, 'layouts', idParam(req), 'layout');
  res.json({ data: await db.query(
    `SELECT v.id, v.version_no, v.comment, v.checksum_sha256, v.created_at, u.username AS created_by_user
       FROM layout_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.layout_id = ? ORDER BY v.version_no DESC`, [layout.id]) });
}));

r.get('/:id/versions/:version', requirePermission('layouts.view'), ah(async (req, res) => {
  const layout = await getScoped(req, 'layouts', idParam(req), 'layout');
  const v = await one<any>(db, 'SELECT * FROM layout_versions WHERE layout_id = ? AND version_no = ?', [layout.id, Number(req.params.version)]);
  if (!v) throw notFound('version');
  res.json({ data: { ...v, document: JSON.parse(v.document) } });
}));

/** Metadata and workflow status. Approval requires layouts.approve (FR-035 approval records). */
r.put('/:id', requirePermission('layouts.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const before = await getScoped(req, 'layouts', id, 'layout');
  const d = validate<any>(req.body, {
    name: { type: 'string' }, status: { type: 'string', enum: ['draft', 'in_review', 'approved', 'published', 'archived'] },
  }, true);
  if ((d.status === 'approved' && !hasPermission(req.user, 'layouts.approve')) || (d.status === 'published' && !hasPermission(req.user, 'layouts.publish'))) {
    throw forbidden(`changing status to ${d.status} needs layouts.${d.status === 'approved' ? 'approve' : 'publish'}`);
  }
  if (d.status === 'approved') {
    const { document } = await getLayout(req, id);
    if (document && !validateLayout(document).valid) throw badRequest('layout has validation errors; fix them before approval');
  }
  await db.query(
    `UPDATE layouts SET name = COALESCE(?, name), status = COALESCE(?, status),
            approved_by = IF(? = 'approved', ?, approved_by), approved_at = IF(? = 'approved', UTC_TIMESTAMP(), approved_at),
            updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [d.name || null, d.status || null, d.status || '', req.user!.id, d.status || '', id]);
  await audit(req, d.status ? `status_${d.status}` : 'update', 'layout', id, { before, after: d, orgId: before.organization_id });
  res.json({ data: await getLayout(req, id) });
}));

/** Save a new immutable version. Approved/published layouts are never overwritten in place. */
r.post('/:id/versions', requirePermission('layouts.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const layout = await getScoped(req, 'layouts', id, 'layout');
  const doc = checkDocument(req.body && req.body.document);
  const comment = req.body && typeof req.body.comment === 'string' ? req.body.comment.slice(0, 500) : null;
  const validation = validateLayout(doc);
  const version = await transaction(async (q) => {
    const v = await saveVersion(q, id, doc, comment, req.user!.id);
    // Editing an approved layout creates a new draft; the approved version stays in history.
    if (layout.status === 'approved' || layout.status === 'published') {
      await q.query("UPDATE layouts SET status = 'draft', updated_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    } else {
      await q.query('UPDATE layouts SET updated_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
    }
    await audit(req, 'new_version', 'layout', id, { after: { version_no: v, objects: doc.objects.length, valid: validation.valid }, orgId: layout.organization_id }, q);
    return v;
  });
  res.status(201).json({ data: { version_no: version, validation, statistics: layoutStatistics(doc) } });
}));

r.post('/:id/validate', requirePermission('layouts.view'), ah(async (req, res) => {
  const doc = req.body && req.body.document ? checkDocument(req.body.document) : (await getLayout(req, idParam(req))).document;
  if (!doc) throw notFound('layout document');
  res.json({ data: { ...validateLayout(doc), statistics: layoutStatistics(doc) } });
}));

/**
 * FR-035: exports rendered in the browser (PNG, print/PDF, SVG) are recorded here so every
 * export appears in the audit log, like the server-side ones.
 */
r.post('/:id/export-record', requirePermission('layouts.export'), ah(async (req, res) => {
  const id = idParam(req);
  const layout = await getScoped(req, 'layouts', id, 'layout');
  const d = validate<any>(req.body, { format: { type: 'string', required: true, enum: ['png', 'pdf', 'svg'] }, version_no: { type: 'integer', min: 1 } });
  await audit(req, 'export', 'layout', id, { after: { format: d.format, version_no: d.version_no, rendered: 'browser' }, orgId: layout.organization_id });
  res.status(201).json({ data: { recorded: true } });
}));

/**
 * The linked field's drawn boundary converted to this layout's local metres (FR-006 field
 * boundary): origin = south-west corner of the boundary's bounding box.
 */
r.get('/:id/field-geometry', requirePermission('layouts.view'), ah(async (req, res) => {
  const layout = await getScoped(req, 'layouts', idParam(req), 'layout');
  const src = layout.field_id
    ? await one<any>(db, 'SELECT boundary_geojson AS g, code AS name FROM fields WHERE id = ?', [layout.field_id])
    : await one<any>(db, "SELECT geojson AS g, 'farm boundary' AS name FROM farm_boundaries WHERE farm_id = ? AND is_current = 1", [layout.farm_id]);
  if (!src || !src.g) throw notFound(layout.field_id ? 'field boundary (draw it on the farm map first)' : 'farm boundary');
  let g = JSON.parse(src.g);
  if (g.type === 'MultiPolygon') {
    if (g.coordinates.length !== 1) throw badRequest('the boundary has several parts; only single polygons can be used as a layout field');
    g = { type: 'Polygon', coordinates: g.coordinates[0] };
  }
  const outer: [number, number][] = g.coordinates[0];
  const lngs = outer.map((p) => p[0]), lats = outer.map((p) => p[1]);
  const origin: [number, number] = [Math.min(...lngs), Math.min(...lats)];
  const ring = outer.map((p) => toLocalMetres(p, origin).map((v) => Math.round(v * 1000) / 1000) as [number, number]);
  const width = Math.ceil(Math.max(...ring.map((p) => p[0])) * 100) / 100, length = Math.ceil(Math.max(...ring.map((p) => p[1])) * 100) / 100;
  res.json({ data: { source: src.name, origin, width, length, boundary: ring, holes_ignored: g.coordinates.length - 1,
    method: 'local tangent plane about the south-west corner (< 0.1% error over a few km)' } });
}));

/** Server-side export: SVG and GeoJSON-free JSON. PNG/PDF are rendered in the browser from the same SVG. */
r.post('/:id/export', requirePermission('layouts.export'), ah(async (req, res) => {
  const id = idParam(req);
  const { layout, document } = await getLayout(req, id);
  if (!document) throw notFound('layout document');
  const format = String((req.body && req.body.format) || 'svg');
  await audit(req, 'export', 'layout', id, { after: { format }, orgId: layout.organization_id });
  const safeName = String(layout.name).replace(/[^A-Za-z0-9_-]+/g, '_');
  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.json"`);
    return res.json(document);
  }
  if (format !== 'svg') throw badRequest('server export supports svg and json; PNG and PDF are produced by the designer');
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}.svg"`);
  res.send(layoutToSvg(document, layout.name));
}));

export async function saveVersion(q: typeof db, layoutId: number, doc: LayoutDocument, comment: string | null, userId: number) {
  const last = await one<any>(q, 'SELECT MAX(version_no) AS v FROM layout_versions WHERE layout_id = ? FOR UPDATE', [layoutId]);
  const v = ((last && last.v) || 0) + 1;
  const json = JSON.stringify(doc);
  const ins = await q.query<any>(`INSERT INTO layout_versions (layout_id, version_no, document, checksum_sha256, comment, created_by)
                                  VALUES (?, ?, ?, ?, ?, ?)`, [layoutId, v, json, crypto.createHash('sha256').update(json).digest('hex'), comment, userId]);
  await q.query('UPDATE layouts SET current_version_id = ? WHERE id = ?', [ins.insertId, layoutId]);
  // Keep the relational object index in step for reporting (document stays authoritative).
  await q.query('DELETE FROM layout_objects WHERE layout_id = ?', [layoutId]);
  for (const o of doc.objects) {
    await q.query(`INSERT INTO layout_objects (layout_id, object_uid, object_type, x_m, y_m, width_m, length_m, height_m, rotation_deg, crop_id, properties, created_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM crops WHERE code = ? ORDER BY organization_id IS NULL LIMIT 1), ?, ?)`,
      [layoutId, String(o.id).slice(0, 64), o.type, o.x, o.y, o.w, o.l, o.height || null, o.rotation || 0, o.crop_code || null,
        JSON.stringify({ label: o.label, row_spacing: o.row_spacing, plant_spacing: o.plant_spacing, layer: o.layer }), userId]);
  }
  return v;
}

const esc = (s: string) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' } as any)[c]);

export function layoutToSvg(doc: LayoutDocument, title = 'layout'): string {
  const W = doc.field.width, L = doc.field.length;
  const colors: Record<string, string> = { bed: '#8BC34A', path: '#D7CCC8', road: '#9E9E9E', building: '#795548', greenhouse: '#B3E5FC',
    tree_row: '#2E7D32', tree: '#1B5E20', water_tank: '#1E88E5', pipe: '#0D47A1', pump: '#0D47A1', hydro_channel: '#4DD0E1', rack: '#90A4AE' };
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ${W + 2} ${L + 2}" width="${Math.min(2000, W * 10)}" font-family="sans-serif">`);
  parts.push(`<title>${esc(title)}</title><g transform="translate(0 ${L}) scale(1 -1)">`);
  parts.push(`<rect x="0" y="0" width="${W}" height="${L}" fill="#F1F8E9" stroke="#33691E" stroke-width="0.2"/>`);
  for (const o of doc.objects) {
    const cx = o.x + o.w / 2, cy = o.y + o.l / 2;
    parts.push(`<g transform="rotate(${o.rotation || 0} ${cx} ${cy})"><rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.l}" fill="${esc(o.color || colors[o.type] || '#BDBDBD')}" fill-opacity="0.8" stroke="#333" stroke-width="0.05"/></g>`);
    if (o.type === 'bed') {
      for (const row of generatePlantRows(o)) {
        parts.push(`<line x1="${row.x1}" y1="${row.y1}" x2="${row.x2}" y2="${row.y2}" stroke="#33691E" stroke-width="0.03"/>`);
        if (row.plants.length <= 400) for (const [px, py] of row.plants) parts.push(`<circle cx="${px}" cy="${py}" r="${Math.min(0.15, (o.plant_spacing || 0.3) / 3)}" fill="#1B5E20"/>`);
      }
    }
  }
  parts.push('</g>');
  for (const o of doc.objects) {
    if (!o.label) continue;
    parts.push(`<text x="${o.x + o.w / 2}" y="${L - (o.y + o.l / 2)}" font-size="${Math.max(0.6, Math.min(o.w, o.l) / 6)}" text-anchor="middle" fill="#000">${esc(o.label)}</text>`);
  }
  parts.push('</svg>');
  return parts.join('\n');
}

export default r;
