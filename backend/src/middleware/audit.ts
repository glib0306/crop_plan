import { Request } from 'express';
import { db, Queryable } from '../db';

/** FR-035 audit trail. Failures to audit are logged but never break the request. */
export async function audit(
  req: Request,
  action: string,
  entityType: string,
  entityId: string | number | null,
  data: { before?: any; after?: any; outcome?: 'success' | 'failure'; orgId?: number | null; userId?: number | null } = {},
  q: Queryable = db,
): Promise<void> {
  try {
    await q.query(
      `INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id, http_method, path, ip_address,
                               before_data, after_data, outcome, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.orgId !== undefined ? data.orgId : req.user ? req.user.organizationId : null,
        data.userId !== undefined ? data.userId : req.user ? req.user.id : null,
        action, entityType, entityId == null ? null : String(entityId),
        req.method, req.originalUrl.slice(0, 191), (req.ip || '').slice(0, 45),
        data.before === undefined ? null : JSON.stringify(redact(data.before)),
        data.after === undefined ? null : JSON.stringify(redact(data.after)),
        data.outcome || 'success',
        req.user ? req.user.id : null,
      ],
    );
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[audit] failed to write audit log:', (e as Error).message);
  }
}

const SECRET_KEYS = /password|token|secret|hash/i;
function redact(v: any): any {
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(redact);
  const o: any = {};
  for (const k of Object.keys(v)) o[k] = SECRET_KEYS.test(k) ? '[redacted]' : redact(v[k]);
  return o;
}
