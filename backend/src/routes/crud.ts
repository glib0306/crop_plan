/**
 * Generic organisation-scoped CRUD for simple resources. Provides validation,
 * tenant isolation, parent-ownership checks, pagination, filtering and auditing.
 */
import { Request, Router } from 'express';
import { db, one, transaction } from '../db';
import { ah, badRequest, idParam, notFound, pagination, Schema, validate } from '../http';
import { audit } from '../middleware/audit';
import { orgScope, requirePermission, scopeSql } from '../middleware/auth';

export interface CrudOptions {
  table: string;
  entity: string;
  module: string; // permission module, e.g. "farms"
  schema: Schema;
  /** columns that reference org-scoped parents and must belong to the same organisation */
  parents?: Record<string, string>; // column -> table
  filters?: string[]; // query params allowed as equality filters
  searchColumn?: string;
  orderBy?: string;
  allowDelete?: boolean;
  /** derive or check fields (e.g. area from a boundary) before insert/update */
  prepare?: (data: any, req: Request, before?: any) => Promise<any> | any;
}

export async function assertParents(q: typeof db, parents: Record<string, string> | undefined, data: any, orgId: number) {
  for (const [col, table] of Object.entries(parents || {})) {
    if (data[col] == null) continue;
    const row = await one(q, `SELECT id FROM \`${table}\` WHERE id = ? AND organization_id = ?`, [data[col], orgId]);
    if (!row) throw badRequest(`${col} does not exist in this organisation`);
  }
}

export function crudRouter(o: CrudOptions): Router {
  const r = Router();
  const T = '`' + o.table + '`';

  r.get('/', requirePermission(`${o.module}.view`), ah(async (req, res) => {
    const { limit, offset, page } = pagination(req);
    const scope = scopeSql(req, 't');
    const where = [scope.sql];
    const params = [...scope.params];
    for (const f of o.filters || []) {
      if (req.query[f] != null && req.query[f] !== '') { where.push(`t.\`${f}\` = ?`); params.push(String(req.query[f])); }
    }
    if (o.searchColumn && req.query.q) { where.push(`t.\`${o.searchColumn}\` LIKE ?`); params.push(`%${String(req.query.q)}%`); }
    const rows = await db.query<any[]>(`SELECT t.* FROM ${T} t WHERE ${where.join(' AND ')} ORDER BY ${o.orderBy || 't.id DESC'} LIMIT ? OFFSET ?`, [...params, limit, offset]);
    const total = await one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${T} t WHERE ${where.join(' AND ')}`, params);
    res.json({ data: rows, page, limit, total: total ? total.n : 0 });
  }));

  r.get('/:id', requirePermission(`${o.module}.view`), ah(async (req, res) => {
    res.json({ data: await getScoped(req, o.table, idParam(req), o.entity) });
  }));

  r.post('/', requirePermission(`${o.module}.create`), ah(async (req, res) => {
    let data = validate<any>(req.body, o.schema);
    if (o.prepare) data = await o.prepare(data, req);
    const orgId = orgScope(req, true)!;
    const id = await transaction(async (q) => {
      await assertParents(q, o.parents, data, orgId);
      const cols = Object.keys(data);
      const result = await q.query<any>(
        `INSERT INTO ${T} (organization_id, ${cols.map((c) => '`' + c + '`').join(', ')}, created_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`,
        [orgId, ...cols.map((c) => data[c]), req.user!.id]);
      await audit(req, 'create', o.entity, result.insertId, { after: data, orgId }, q);
      return result.insertId as number;
    });
    res.status(201).json({ data: await getScoped(req, o.table, id, o.entity) });
  }));

  r.put('/:id', requirePermission(`${o.module}.edit`), ah(async (req, res) => {
    const id = idParam(req);
    const before = await getScoped(req, o.table, id, o.entity);
    let data = validate<any>(req.body, o.schema, true);
    if (o.prepare) data = await o.prepare(data, req, before);
    const cols = Object.keys(data);
    if (!cols.length) throw badRequest('no updatable fields given');
    await transaction(async (q) => {
      await assertParents(q, o.parents, data, before.organization_id);
      await q.query(`UPDATE ${T} SET ${cols.map((c) => '`' + c + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ? AND organization_id = ?`,
        [...cols.map((c) => data[c]), id, before.organization_id]);
      await audit(req, 'update', o.entity, id, { before, after: data, orgId: before.organization_id }, q);
    });
    res.json({ data: await getScoped(req, o.table, id, o.entity) });
  }));

  if (o.allowDelete !== false) {
    r.delete('/:id', requirePermission(`${o.module}.delete`), ah(async (req, res) => {
      const id = idParam(req);
      const before = await getScoped(req, o.table, id, o.entity);
      try {
        await transaction(async (q) => {
          await q.query(`DELETE FROM ${T} WHERE id = ? AND organization_id = ?`, [id, before.organization_id]);
          await audit(req, 'delete', o.entity, id, { before, orgId: before.organization_id }, q);
        });
      } catch (e: any) {
        if (e && e.code === 'ER_ROW_IS_REFERENCED_2') throw badRequest(`this ${o.entity.replace(/_/g, ' ')} is still used by other records`);
        throw e;
      }
      res.status(204).end();
    }));
  }
  return r;
}

export async function getScoped(req: Request, table: string, id: number, entity = table): Promise<any> {
  const scope = scopeSql(req, 't');
  const row = await one(db, `SELECT t.* FROM \`${table}\` t WHERE t.id = ? AND ${scope.sql}`, [id, ...scope.params]);
  if (!row) throw notFound(entity);
  return row;
}

export interface ChildOptions {
  table: string;
  entity: string;
  module: string;
  parent: { table: string; column: string; entity: string };
  schema: Schema;
  orderBy?: string;
  /** compute or check derived fields before insert; may throw HttpError */
  prepare?: (data: any, parent: any, req: Request) => Promise<any> | any;
  /** columns computed by prepare() that must be rewritten on update */
  derived?: string[];
  /** message when a unique key is hit, e.g. "this station already has an observation for that date" */
  duplicate?: string;
}

/**
 * CRUD for tables without organization_id whose parent row is organisation-scoped
 * (e.g. climate_observations -> climate_stations). Ownership is always checked via the parent.
 */
const dupMessage = (o: ChildOptions) => o.duplicate || `this ${o.entity.replace(/_/g, ' ')} already exists`;

export function childRouter(o: ChildOptions): Router {
  const r = Router();
  const T = '`' + o.table + '`', P = '`' + o.parent.table + '`', C = '`' + o.parent.column + '`';
  const childScoped = async (req: Request, id: number) => {
    const scope = scopeSql(req, 'p');
    const row = await one<any>(db, `SELECT c.*, p.organization_id AS _org FROM ${T} c JOIN ${P} p ON p.id = c.${C} WHERE c.id = ? AND ${scope.sql}`, [id, ...scope.params]);
    if (!row) throw notFound(o.entity);
    return row;
  };

  r.get('/', requirePermission(`${o.module}.view`), ah(async (req, res) => {
    const pid = Number(req.query[o.parent.column]);
    if (!Number.isInteger(pid) || pid <= 0) throw badRequest(`${o.parent.column} query parameter is required`);
    await getScoped(req, o.parent.table, pid, o.parent.entity);
    const { limit, offset, page } = pagination(req);
    const rows = await db.query(`SELECT * FROM ${T} WHERE ${C} = ? ORDER BY ${o.orderBy || 'id DESC'} LIMIT ? OFFSET ?`, [pid, limit, offset]);
    res.json({ data: rows, page, limit });
  }));

  r.post('/', requirePermission(`${o.module}.create`), ah(async (req, res) => {
    let data = validate<any>(req.body, { ...o.schema, [o.parent.column]: { type: 'integer', required: true, min: 1 } });
    const parent = await getScoped(req, o.parent.table, data[o.parent.column], o.parent.entity);
    if (o.prepare) data = await o.prepare(data, parent, req);
    const cols = Object.keys(data);
    const id = await transaction(async (q) => {
      const ins = await q.query<any>(`INSERT INTO ${T} (${cols.map((c) => '`' + c + '`').join(', ')}, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?)`,
        [...cols.map((c) => data[c]), req.user!.id]).catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest(dupMessage(o)); throw e; });
      await audit(req, 'create', o.entity, ins.insertId, { after: data, orgId: parent.organization_id }, q);
      return ins.insertId;
    });
    res.status(201).json({ data: await one(db, `SELECT * FROM ${T} WHERE id = ?`, [id]) });
  }));

  r.put('/:id', requirePermission(`${o.module}.edit`), ah(async (req, res) => {
    const id = idParam(req);
    const before = await childScoped(req, id);
    const changes = validate<any>(req.body, o.schema, true);
    if (!Object.keys(changes).length) throw badRequest('no updatable fields given');
    const merged: any = {};
    for (const k of Object.keys(o.schema)) merged[k] = k in changes ? changes[k] : before[k];
    merged[o.parent.column] = before[o.parent.column];
    const prepared = o.prepare ? await o.prepare(merged, { id: before[o.parent.column], organization_id: before._org }, req) : merged;
    const cols = [...Object.keys(changes), ...(o.derived || [])].filter((c, i, a) => a.indexOf(c) === i && c in prepared);
    await db.query(`UPDATE ${T} SET ${cols.map((c) => '`' + c + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((c) => prepared[c]), id])
      .catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest(dupMessage(o)); throw e; });
    await audit(req, 'update', o.entity, id, { before, after: changes, orgId: before._org });
    res.json({ data: await one(db, `SELECT * FROM ${T} WHERE id = ?`, [id]) });
  }));

  r.delete('/:id', requirePermission(`${o.module}.delete`), ah(async (req, res) => {
    const id = idParam(req);
    const before = await childScoped(req, id);
    await db.query(`DELETE FROM ${T} WHERE id = ?`, [id]);
    await audit(req, 'delete', o.entity, id, { before, orgId: before._org });
    res.status(204).end();
  }));
  return r;
}
