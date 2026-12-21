/**
 * Session authentication, CSRF protection, RBAC and organisation scoping.
 *
 * Sessions: random 256-bit token in an httpOnly, SameSite=Strict cookie; only its
 * SHA-256 hash is stored (user_sessions), so a database leak does not leak sessions.
 * CSRF: every state-changing request with a session must send X-CSRF-Token equal
 * to the per-session token (synchroniser-token pattern).
 */
import * as crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { db, one } from '../db';
import { forbidden, HttpError } from '../http';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  organizationId: number | null;
  isSuperAdmin: boolean;
  permissions: Set<string>;
  roles: string[];
  /** Password was issued or reset by an administrator and must be changed before other use. */
  mustChangePassword?: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: number;
      csrfToken?: string;
    }
  }
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');

/**
 * Permissions of a user from all roles assigned to them. Roles are either system roles
 * (organization_id NULL) or roles of the user's own organisation; a role from another
 * organisation is ignored even if it was somehow assigned.
 */
export async function loadPermissions(userId: number): Promise<{ permissions: Set<string>; roles: string[] }> {
  const rows = await db.query<{ code: string; role: string }[]>(
    `SELECT p.code, r.code AS role FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
       JOIN users u ON u.id = ur.user_id
      WHERE ur.user_id = ? AND (r.organization_id IS NULL OR r.organization_id = u.organization_id)`, [userId]);
  return {
    permissions: new Set(rows.filter((r) => r.code).map((r) => r.code)),
    roles: Array.from(new Set(rows.map((r) => r.role))),
  };
}

/** Attach req.user when a valid session cookie is present. Never rejects by itself. */
export async function sessionMiddleware(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies && req.cookies[config.session.cookieName];
    if (!token || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return next();
    const s = await one<any>(db,
      `SELECT s.id, s.csrf_token, u.id AS user_id, u.username, u.full_name, u.organization_id, u.is_super_admin, u.password_changed_at
         FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP() AND u.is_active = 1`,
      [sha256(token)]);
    if (!s) return next();
    const { permissions, roles } = await loadPermissions(s.user_id);
    req.user = {
      id: s.user_id, username: s.username, fullName: s.full_name,
      organizationId: s.organization_id, isSuperAdmin: !!s.is_super_admin, permissions, roles,
      mustChangePassword: s.password_changed_at == null,
    };
    req.sessionId = s.id;
    req.csrfToken = s.csrf_token;
    next();
  } catch (e) {
    next(e);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'authentication required'));
  // An administrator-issued password only opens the /auth endpoints (profile, change password, logout).
  if (req.user.mustChangePassword && !/^\/api\/v1\/auth\//.test(req.originalUrl)) {
    return next(new HttpError(403, 'password change required: set a new password on your profile page'));
  }
  next();
}

const SAFE = ['GET', 'HEAD', 'OPTIONS'];
/**
 * Writes made with a session must carry that session's CSRF token. Signing in is exempt: it does not act on the
 * existing session but replaces it, and a freshly loaded login page cannot know the old session's token, so a
 * browser still holding a valid cookie could otherwise never sign in again. Cross-site sign-in is still blocked by
 * the SameSite=Strict cookie and the JSON-only body (a cross-site JSON POST needs CORS, which this API never grants).
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction) {
  if (SAFE.indexOf(req.method) >= 0 || !req.sessionId) return next();
  if (req.method === 'POST' && req.path === '/auth/login') return next();
  const sent = req.get('x-csrf-token') || '';
  const expected = req.csrfToken || '';
  if (sent.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected))) {
    return next(new HttpError(403, 'invalid or missing CSRF token'));
  }
  next();
}

export function hasPermission(user: AuthUser | undefined, code: string): boolean {
  return !!user && (user.isSuperAdmin || user.permissions.has(code));
}

export const requirePermission = (...codes: string[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, 'authentication required'));
  if (!codes.every((c) => hasPermission(req.user, c))) return next(forbidden(`missing permission: ${codes.join(', ')}`));
  next();
};

/**
 * Organisation the request acts on. Ordinary users are pinned to their own
 * organisation; a super administrator may pick one with ?organization_id=.
 * Returns null only for a super admin listing across all organisations.
 */
export function orgScope(req: Request, forWrite = false): number | null {
  const u = req.user!;
  const requested = Number(req.query.organization_id || (req.body && req.body.organization_id)) || null;
  if (u.isSuperAdmin) {
    if (forWrite && !requested && !u.organizationId) throw new HttpError(400, 'organization_id is required');
    return requested || (forWrite ? u.organizationId : null);
  }
  if (!u.organizationId) throw forbidden('user has no organisation');
  if (requested && requested !== u.organizationId) throw forbidden('cross-organisation access denied');
  return u.organizationId;
}

/** SQL fragment restricting `alias.organization_id` to the request scope. */
export function scopeSql(req: Request, alias: string): { sql: string; params: any[] } {
  const org = orgScope(req);
  return org == null ? { sql: '1=1', params: [] } : { sql: `${alias}.organization_id = ?`, params: [org] };
}
