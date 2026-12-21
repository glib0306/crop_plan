import * as bcrypt from 'bcryptjs';
import { Request, Router } from 'express';
import { config } from '../config';
import { db, one, Queryable, transaction } from '../db';
import { ah, badRequest, forbidden, idParam, notFound, pagination, validate } from '../http';
import { audit } from '../middleware/audit';
import { hasPermission, orgScope, requirePermission } from '../middleware/auth';
import { checkPasswordPolicy } from './auth';

export const organizations = Router();

const ORG_SCHEMA = {
  code: { type: 'string', required: true, maxLength: 64, pattern: /^[A-Za-z0-9_-]+$/ },
  name: { type: 'string', required: true },
  legal_name: { type: 'string' },
  country: { type: 'string', maxLength: 64 },
  address: { type: 'string', maxLength: 2000 },
  phone: { type: 'string', maxLength: 64 },
  email: { type: 'string' },
  default_unit_system: { type: 'string', enum: ['metric', 'imperial'] },
  default_language: { type: 'string', maxLength: 16 },
  timezone: { type: 'string', maxLength: 64 },
  is_active: { type: 'boolean' },
} as const;

organizations.get('/', requirePermission('organizations.view'), ah(async (req, res) => {
  const { limit, offset, page } = pagination(req);
  const own = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  const rows = await db.query<any[]>(
    `SELECT o.*, (SELECT COUNT(*) FROM farms f WHERE f.organization_id = o.id) AS farm_count
       FROM organizations o WHERE (? IS NULL OR o.id = ?) ORDER BY o.name LIMIT ? OFFSET ?`, [own, own, limit, offset]);
  res.json({ data: rows, page, limit });
}));

organizations.post('/', requirePermission('organizations.create'), ah(async (req, res) => {
  if (!req.user!.isSuperAdmin) throw forbidden('only a super administrator can create organisations');
  const d = validate<any>(req.body, ORG_SCHEMA as any);
  const r = await db.query<any>(
    `INSERT INTO organizations (code, name, legal_name, country, address, phone, email, default_unit_system, default_language, timezone, is_active, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.code, d.name, d.legal_name, d.country, d.address, d.phone, d.email, d.default_unit_system || 'metric',
      d.default_language || 'en', d.timezone || 'UTC', d.is_active === false ? 0 : 1, req.user!.id]).catch(dup('organisation code'));
  await audit(req, 'create', 'organization', r.insertId, { after: d, orgId: r.insertId });
  res.status(201).json({ data: await one(db, 'SELECT * FROM organizations WHERE id = ?', [r.insertId]) });
}));

organizations.get('/:id', requirePermission('organizations.view'), ah(async (req, res) => {
  const id = idParam(req);
  if (!req.user!.isSuperAdmin && req.user!.organizationId !== id) throw notFound('organization');
  const o = await one(db, 'SELECT * FROM organizations WHERE id = ?', [id]);
  if (!o) throw notFound('organization');
  const branches = await db.query('SELECT * FROM organization_branches WHERE organization_id = ? ORDER BY name', [id]);
  const stats = await one(db,
    `SELECT (SELECT COUNT(*) FROM farms WHERE organization_id = ?) AS farms,
            (SELECT COUNT(*) FROM users WHERE organization_id = ?) AS users,
            (SELECT COUNT(*) FROM audit_logs WHERE organization_id = ? AND created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)) AS activity_30d`,
    [id, id, id]);
  res.json({ data: { ...o, branches, stats } });
}));

organizations.put('/:id', requirePermission('organizations.edit'), ah(async (req, res) => {
  const id = idParam(req);
  if (!req.user!.isSuperAdmin && req.user!.organizationId !== id) throw notFound('organization');
  const before = await one(db, 'SELECT * FROM organizations WHERE id = ?', [id]);
  if (!before) throw notFound('organization');
  const d = validate<any>(req.body, ORG_SCHEMA as any, true);
  if ('is_active' in d) d.is_active = d.is_active ? 1 : 0;
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields to update');
  await db.query(`UPDATE organizations SET ${cols.map((c) => '`' + c + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...cols.map((c) => d[c]), id]).catch(dup('organisation code'));
  await audit(req, 'update', 'organization', id, { before, after: d, orgId: id });
  res.json({ data: await one(db, 'SELECT * FROM organizations WHERE id = ?', [id]) });
}));

// ------------------------------------------------------------------ users (3.2)
export const users = Router();

users.get('/', requirePermission('users.view'), ah(async (req, res) => {
  const org = orgScope(req);
  const rows = await db.query(
    `SELECT u.id, u.organization_id, u.branch_id, u.username, u.email, u.full_name, u.user_category, u.is_active, u.is_super_admin, u.last_login_at,
            (u.password_changed_at IS NULL) AS must_change_password,
            GROUP_CONCAT(r.code ORDER BY r.code) AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
      WHERE (? IS NULL OR u.organization_id = ?) GROUP BY u.id ORDER BY u.username`, [org, org]);
  res.json({ data: rows });
}));

users.post('/', requirePermission('users.manage_users'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    username: { type: 'string', required: true, maxLength: 64, pattern: /^[A-Za-z0-9_.-]{3,64}$/ },
    full_name: { type: 'string', required: true },
    email: { type: 'string' },
    password: { type: 'string', required: true, maxLength: 200 },
    user_category: { type: 'string', required: true, maxLength: 64 },
    roles: { type: 'array', required: true },
  });
  checkPasswordPolicy(d.password);
  const orgId = orgScope(req, true);
  const roles: string[] = d.roles.map(String);
  if (roles.indexOf('super_admin') >= 0 && !req.user!.isSuperAdmin) throw forbidden('cannot grant super_admin');
  const hash = await bcrypt.hash(d.password, config.security.bcryptRounds);
  const id = await transaction(async (q) => {
    const r = await q.query<any>(
      `INSERT INTO users (organization_id, username, email, full_name, password_hash, user_category, is_active, is_super_admin, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)`, [orgId, d.username, d.email, d.full_name, hash, d.user_category, req.user!.id]).catch(dup('username'));
    const roleRows = await q.query<any[]>(
      `SELECT r.id, r.code, (SELECT GROUP_CONCAT(p.code SEPARATOR ',') FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id) AS perms
         FROM roles r WHERE r.code IN (?) AND (r.organization_id IS NULL OR r.organization_id = ?)`, [roles.length ? roles : [''], orgId]);
    if (roleRows.length !== roles.length) throw badRequest('unknown role in roles');
    canGrant(req, Array.from(new Set(roleRows.flatMap((x) => (x.perms ? String(x.perms).split(',') : [])))));
    for (const role of roleRows) await q.query('INSERT INTO user_roles (user_id, role_id, created_by) VALUES (?, ?, ?)', [r.insertId, role.id, req.user!.id]);
    await audit(req, 'create', 'user', r.insertId, { after: { ...d, password: undefined }, orgId }, q);
    return r.insertId;
  });
  res.status(201).json({ data: { id } });
}));

users.put('/:id/active', requirePermission('users.manage_users'), ah(async (req, res) => {
  const id = idParam(req);
  const d = validate<{ is_active: boolean }>(req.body, { is_active: { type: 'boolean', required: true } });
  const org = orgScope(req);
  const u = await one<any>(db, 'SELECT id, organization_id FROM users WHERE id = ? AND (? IS NULL OR organization_id = ?)', [id, org, org]);
  if (!u) throw notFound('user');
  if (id === req.user!.id) throw badRequest('you cannot deactivate yourself');
  await db.query('UPDATE users SET is_active = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [d.is_active ? 1 : 0, id]);
  if (!d.is_active) await db.query('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [id]);
  await audit(req, d.is_active ? 'activate' : 'deactivate', 'user', id, { orgId: u.organization_id });
  res.json({ data: { id, is_active: d.is_active } });
}));

// ------------------------------------------------------------------ roles and permissions (3.3)
/**
 * Roles visible to the request: system roles (organization_id NULL) plus the organisation's own.
 * Rules: only a super administrator changes system roles; an editor can never put a permission
 * into a role (or give a user a role) that carries a permission the editor does not hold.
 */
async function visibleRoles(req: Request) {
  const org = req.user!.isSuperAdmin ? (Number(req.query.organization_id) || req.user!.organizationId) : req.user!.organizationId;
  return db.query<any[]>(
    `SELECT r.id, r.organization_id, r.code, r.name, r.description, r.is_system,
            (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) AS user_count,
            (SELECT GROUP_CONCAT(p.code ORDER BY p.code SEPARATOR ',') FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id) AS permission_codes
       FROM roles r WHERE r.organization_id IS NULL OR r.organization_id = ? ORDER BY r.is_system DESC, r.name`, [org]);
}

function canGrant(req: Request, codes: string[]) {
  const missing = codes.filter((c) => !hasPermission(req.user, c));
  if (missing.length) throw forbidden(`you cannot grant permissions you do not hold: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? '…' : ''}`);
}

async function editableRole(req: Request, id: number) {
  const role = await one<any>(db, 'SELECT * FROM roles WHERE id = ?', [id]);
  if (!role) throw notFound('role');
  if (role.organization_id == null || role.is_system) {
    if (!req.user!.isSuperAdmin) throw forbidden('system roles can only be changed by a super administrator');
  } else if (!req.user!.isSuperAdmin && role.organization_id !== req.user!.organizationId) throw notFound('role');
  return role;
}

async function setRolePermissions(q: Queryable, roleId: number, codes: string[], userId: number) {
  const perms = codes.length ? await q.query<any[]>('SELECT id, code FROM permissions WHERE code IN (?)', [codes]) : [];
  if (perms.length !== new Set(codes).size) throw badRequest('unknown permission code');
  await q.query('DELETE FROM role_permissions WHERE role_id = ?', [roleId]);
  for (const p of perms) await q.query('INSERT INTO role_permissions (role_id, permission_id, created_by) VALUES (?, ?, ?)', [roleId, p.id, userId]);
}

users.get('/roles', requirePermission('users.view'), ah(async (req, res) => {
  const rows = await visibleRoles(req);
  res.json({ data: rows.map((r) => ({ ...r, permissions: r.permission_codes ? String(r.permission_codes).split(',') : [], permission_codes: undefined })) });
}));

users.get('/permissions', requirePermission('users.view'), ah(async (_req, res) => {
  res.json({ data: await db.query('SELECT code, module, action, description FROM permissions ORDER BY module, action') });
}));

const ROLE_SCHEMA = {
  code: { type: 'string', required: true, maxLength: 64, pattern: /^[a-z][a-z0-9_]{1,63}$/ },
  name: { type: 'string', required: true },
  description: { type: 'string', maxLength: 2000 },
  permissions: { type: 'array', required: true },
} as const;

users.post('/roles', requirePermission('users.manage_users'), ah(async (req, res) => {
  const d = validate<any>(req.body, ROLE_SCHEMA as any);
  const org = orgScope(req, true);
  const codes: string[] = d.permissions.map(String);
  canGrant(req, codes);
  const sys = await one<any>(db, 'SELECT id FROM roles WHERE organization_id IS NULL AND code = ?', [d.code]);
  if (sys) throw badRequest('that code is used by a system role');
  const id = await transaction(async (q) => {
    const r = await q.query<any>('INSERT INTO roles (organization_id, code, name, description, is_system, created_by) VALUES (?, ?, ?, ?, 0, ?)',
      [org, d.code, d.name, d.description || null, req.user!.id]).catch(dup('role code'));
    await setRolePermissions(q, r.insertId, codes, req.user!.id);
    await audit(req, 'create', 'role', r.insertId, { after: d, orgId: org }, q);
    return r.insertId;
  });
  res.status(201).json({ data: { id } });
}));

users.put('/roles/:id', requirePermission('users.manage_users'), ah(async (req, res) => {
  const role = await editableRole(req, idParam(req));
  const d = validate<any>(req.body, ROLE_SCHEMA as any, true);
  if (d.code !== undefined && d.code !== role.code) throw badRequest('the role code cannot be changed');
  const codes: string[] | undefined = d.permissions ? d.permissions.map(String) : undefined;
  if (codes) {
    // only the permissions being added must be held by the editor; removing is always allowed
    const current = await db.query<any[]>('SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?', [role.id]);
    const had = new Set(current.map((x) => x.code));
    canGrant(req, codes.filter((c) => !had.has(c)));
  }
  await transaction(async (q) => {
    if (d.name || d.description !== undefined) {
      await q.query('UPDATE roles SET name = ?, description = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
        [d.name || role.name, d.description === undefined ? role.description : d.description, role.id]);
    }
    if (codes) await setRolePermissions(q, role.id, codes, req.user!.id);
    await audit(req, 'update', 'role', role.id, { before: role, after: d, orgId: role.organization_id }, q);
  });
  res.json({ data: { id: role.id } });
}));

users.delete('/roles/:id', requirePermission('users.manage_users'), ah(async (req, res) => {
  const role = await editableRole(req, idParam(req));
  if (role.is_system) throw badRequest('system roles cannot be deleted');
  const used = await one<any>(db, 'SELECT COUNT(*) AS n FROM user_roles WHERE role_id = ?', [role.id]);
  if (used && used.n) throw badRequest(`the role is assigned to ${used.n} user(s); remove it from them first`);
  await transaction(async (q) => {
    await q.query('DELETE FROM role_permissions WHERE role_id = ?', [role.id]);
    await q.query('DELETE FROM roles WHERE id = ?', [role.id]);
    await audit(req, 'delete', 'role', role.id, { before: role, orgId: role.organization_id }, q);
  });
  res.status(204).end();
}));

// ------------------------------------------------------------------ sessions (3.2 session management)
users.get('/sessions', requirePermission('users.manage_users'), ah(async (req, res) => {
  const org = orgScope(req);
  res.json({ data: await db.query(
    `SELECT s.id, s.user_id, u.username, u.full_name, s.ip_address, s.user_agent, s.created_at, s.expires_at
       FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP() AND (? IS NULL OR u.organization_id = ?)
      ORDER BY s.id DESC LIMIT 1000`, [org, org]) });
}));

users.delete('/sessions/:id', requirePermission('users.manage_users'), ah(async (req, res) => {
  const id = idParam(req);
  const org = orgScope(req);
  const s = await one<any>(db, `SELECT s.id, s.user_id, u.organization_id, u.is_super_admin FROM user_sessions s JOIN users u ON u.id = s.user_id
                                 WHERE s.id = ? AND s.revoked_at IS NULL AND (? IS NULL OR u.organization_id = ?)`, [id, org, org]);
  if (!s) throw notFound('session');
  if (s.is_super_admin && !req.user!.isSuperAdmin) throw forbidden('cannot end a super administrator session');
  await db.query('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
  await audit(req, 'revoke_session', 'user_session', id, { after: { user_id: s.user_id }, orgId: s.organization_id });
  res.status(204).end();
}));

// ------------------------------------------------------------------ user edits by administrators
async function managedUser(req: Request, id: number) {
  const org = orgScope(req);
  const u = await one<any>(db, 'SELECT id, organization_id, username, full_name, email, user_category, branch_id, is_super_admin FROM users WHERE id = ? AND (? IS NULL OR organization_id = ?)', [id, org, org]);
  if (!u) throw notFound('user');
  if (u.is_super_admin && !req.user!.isSuperAdmin) throw forbidden('only a super administrator can change a super administrator');
  return u;
}

users.put('/:id', requirePermission('users.manage_users'), ah(async (req, res) => {
  const u = await managedUser(req, idParam(req));
  const d = validate<any>(req.body, {
    full_name: { type: 'string' }, email: { type: 'string' }, user_category: { type: 'string', maxLength: 64 }, branch_id: { type: 'integer', min: 1 },
  }, true);
  if (d.full_name === null || d.user_category === null) throw badRequest('full_name and user_category cannot be empty');
  if (d.branch_id) {
    const b = await one<any>(db, 'SELECT id FROM organization_branches WHERE id = ? AND organization_id = ?', [d.branch_id, u.organization_id]);
    if (!b) throw badRequest('branch_id is not a branch of the user\'s organisation');
  }
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields to update');
  await db.query(`UPDATE users SET ${cols.map((c) => '`' + c + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((c) => d[c]), u.id]);
  await audit(req, 'update', 'user', u.id, { before: u, after: d, orgId: u.organization_id });
  res.json({ data: { id: u.id } });
}));

users.put('/:id/roles', requirePermission('users.manage_users'), ah(async (req, res) => {
  const u = await managedUser(req, idParam(req));
  if (u.id === req.user!.id) throw badRequest('you cannot change your own roles; ask another administrator');
  const d = validate<{ roles: any[] }>(req.body, { roles: { type: 'array', required: true } });
  const codes = Array.from(new Set(d.roles.map(String)));
  if (codes.indexOf('super_admin') >= 0 && !req.user!.isSuperAdmin) throw forbidden('cannot grant super_admin');
  const roles = codes.length ? await db.query<any[]>(
    `SELECT r.id, r.code, (SELECT GROUP_CONCAT(p.code SEPARATOR ',') FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id) AS perms
       FROM roles r WHERE r.code IN (?) AND (r.organization_id IS NULL OR r.organization_id = ?)`, [codes, u.organization_id]) : [];
  if (roles.length !== codes.length) throw badRequest('unknown role in roles');
  const before = await db.query<any[]>('SELECT r.code, r.id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?', [u.id]);
  const had = new Set(before.map((x) => x.id));
  // a role being added may not carry more power than the editor has
  canGrant(req, Array.from(new Set(roles.filter((r) => !had.has(r.id)).flatMap((r) => (r.perms ? String(r.perms).split(',') : [])))));
  await transaction(async (q) => {
    await q.query('DELETE FROM user_roles WHERE user_id = ?', [u.id]);
    for (const r of roles) await q.query('INSERT INTO user_roles (user_id, role_id, created_by) VALUES (?, ?, ?)', [u.id, r.id, req.user!.id]);
    await audit(req, 'set_roles', 'user', u.id, { before: before.map((x) => x.code), after: codes, orgId: u.organization_id }, q);
  });
  res.json({ data: { id: u.id, roles: codes } });
}));

/** Administrator password reset: the user must choose a new password at next sign-in; all sessions end. */
users.post('/:id/reset-password', requirePermission('users.manage_users'), ah(async (req, res) => {
  const u = await managedUser(req, idParam(req));
  if (u.id === req.user!.id) throw badRequest('use your profile page to change your own password');
  const d = validate<{ new_password: string }>(req.body, { new_password: { type: 'string', required: true, maxLength: 200 } });
  checkPasswordPolicy(d.new_password);
  const hash = await bcrypt.hash(d.new_password, config.security.bcryptRounds);
  await db.query('UPDATE users SET password_hash = ?, password_changed_at = NULL, failed_login_count = 0, locked_until = NULL, updated_at = UTC_TIMESTAMP() WHERE id = ?', [hash, u.id]);
  await db.query('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [u.id]);
  await audit(req, 'reset_password', 'user', u.id, { orgId: u.organization_id });
  res.json({ data: { id: u.id, must_change_password: true } });
}));

export function dup(what: string) {
  return (e: any) => {
    if (e && e.code === 'ER_DUP_ENTRY') throw badRequest(`${what} already exists`);
    throw e;
  };
}
