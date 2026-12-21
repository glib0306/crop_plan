import * as bcrypt from 'bcryptjs';
import { Router } from 'express';
import { config } from '../config';
import { db, one } from '../db';
import { ah, badRequest, HttpError, idParam, notFound, validate } from '../http';
import { audit } from '../middleware/audit';
import { randomToken, requireAuth, sha256 } from '../middleware/auth';

const r = Router();

// Constant-time-ish failure path: compare against a dummy hash when the user is unknown.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

r.post('/login', ah(async (req, res) => {
  const body = validate<{ username: string; password: string }>(req.body, {
    username: { type: 'string', required: true, maxLength: 64 },
    password: { type: 'string', required: true, maxLength: 200 },
  });
  const u = await one<any>(db, 'SELECT * FROM users WHERE username = ?', [body.username]);
  const ok = await bcrypt.compare(body.password, u ? u.password_hash : DUMMY_HASH);
  const locked = u && u.locked_until && new Date(String(u.locked_until).replace(' ', 'T') + 'Z') > new Date();
  if (!u || !ok || !u.is_active || locked) {
    if (u && !ok) {
      const fails = u.failed_login_count + 1;
      const lock = fails >= config.security.maxFailedLogins;
      await db.query(
        `UPDATE users SET failed_login_count = ?, locked_until = ${lock ? 'DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)' : 'locked_until'} WHERE id = ?`,
        lock ? [0, config.security.lockMinutes, u.id] : [fails, u.id]);
    }
    await audit(req, 'login', 'user', u ? u.id : null, { outcome: 'failure', after: { username: body.username }, orgId: u ? u.organization_id : null, userId: u ? u.id : null });
    throw new HttpError(401, locked ? 'account temporarily locked; try again later' : 'invalid username or password');
  }
  // Signing in again from a browser that still holds a session ends that older session.
  if (req.sessionId) await db.query('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND revoked_at IS NULL', [req.sessionId]);
  const token = randomToken();
  const csrf = randomToken(24);
  await db.query(
    `INSERT INTO user_sessions (user_id, token_hash, csrf_token, ip_address, user_agent, expires_at)
     VALUES (?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? HOUR))`,
    [u.id, sha256(token), csrf, (req.ip || '').slice(0, 45), (req.get('user-agent') || '').slice(0, 191), config.session.ttlHours]);
  await db.query('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP() WHERE id = ?', [u.id]);
  await audit(req, 'login', 'user', u.id, { orgId: u.organization_id, userId: u.id });
  res.cookie(config.session.cookieName, token, {
    httpOnly: true, sameSite: 'strict', secure: config.session.secureCookie, path: '/', maxAge: config.session.ttlHours * 3600 * 1000,
  });
  res.json({ data: { csrfToken: csrf, must_change_password: u.password_changed_at == null, user: { id: u.id, username: u.username, full_name: u.full_name } } });
}));

r.post('/logout', requireAuth, ah(async (req, res) => {
  await db.query('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE id = ?', [req.sessionId]);
  await audit(req, 'logout', 'user', req.user!.id);
  res.clearCookie(config.session.cookieName, { path: '/' });
  res.status(204).end();
}));

r.get('/profile', requireAuth, ah(async (req, res) => {
  const u = await one<any>(db,
    `SELECT u.id, u.username, u.email, u.full_name, u.user_category, u.organization_id, o.name AS organization_name,
            u.preferred_language, u.preferred_units, u.last_login_at, u.is_super_admin, u.password_changed_at
       FROM users u LEFT JOIN organizations o ON o.id = u.organization_id WHERE u.id = ?`, [req.user!.id]);
  res.json({ data: { ...u, must_change_password: !!req.user!.mustChangePassword, roles: req.user!.roles, csrfToken: req.csrfToken } });
}));

/** Own profile (3.2 user profile management). Username, category and roles are set by administrators. */
r.put('/profile', requireAuth, ah(async (req, res) => {
  const d = validate<any>(req.body, {
    full_name: { type: 'string', maxLength: 191 },
    email: { type: 'string', maxLength: 191, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
    preferred_units: { type: 'string', enum: ['metric', 'imperial'] },
    preferred_language: { type: 'string', maxLength: 16, pattern: /^[a-z]{2}(-[A-Za-z]{2})?$/ },
  }, true);
  if (d.full_name === null) throw badRequest('full_name cannot be empty');
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields to update');
  const before = await one<any>(db, 'SELECT full_name, email, preferred_units, preferred_language FROM users WHERE id = ?', [req.user!.id]);
  await db.query(`UPDATE users SET ${cols.map((c) => '`' + c + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((c) => d[c]), req.user!.id]);
  await audit(req, 'update_profile', 'user', req.user!.id, { before, after: d });
  res.json({ data: { updated: cols } });
}));

/** Own active sessions; the current one is marked so it is not revoked by accident. */
r.get('/sessions', requireAuth, ah(async (req, res) => {
  const rows = await db.query<any[]>(
    `SELECT id, ip_address, user_agent, created_at, expires_at FROM user_sessions
      WHERE user_id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP() ORDER BY id DESC`, [req.user!.id]);
  res.json({ data: rows.map((x) => ({ ...x, current: x.id === req.sessionId })) });
}));

r.delete('/sessions/:id', requireAuth, ah(async (req, res) => {
  const id = idParam(req);
  const s = await one<any>(db, 'SELECT id FROM user_sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL', [id, req.user!.id]);
  if (!s) throw notFound('session');
  if (id === req.sessionId) throw badRequest('use log out to end the current session');
  await db.query('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
  await audit(req, 'revoke_session', 'user_session', id);
  res.status(204).end();
}));

r.get('/permissions', requireAuth, (req, res) => {
  res.json({ data: { super_admin: req.user!.isSuperAdmin, permissions: Array.from(req.user!.permissions).sort() } });
});

r.post('/change-password', requireAuth, ah(async (req, res) => {
  const b = validate<{ current_password: string; new_password: string }>(req.body, {
    current_password: { type: 'string', required: true, maxLength: 200 },
    new_password: { type: 'string', required: true, maxLength: 200 },
  });
  checkPasswordPolicy(b.new_password);
  if (b.new_password === b.current_password) throw badRequest('the new password must differ from the current one');
  const u = await one<any>(db, 'SELECT password_hash FROM users WHERE id = ?', [req.user!.id]);
  if (!u || !(await bcrypt.compare(b.current_password, u.password_hash))) {
    await audit(req, 'change_password', 'user', req.user!.id, { outcome: 'failure' });
    throw badRequest('current password is incorrect');
  }
  const hash = await bcrypt.hash(b.new_password, config.security.bcryptRounds);
  await db.query('UPDATE users SET password_hash = ?, password_changed_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?', [hash, req.user!.id]);
  // Revoke every other session of this user.
  await db.query('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND id <> ? AND revoked_at IS NULL', [req.user!.id, req.sessionId]);
  await audit(req, 'change_password', 'user', req.user!.id);
  res.json({ data: { changed: true } });
}));

export function checkPasswordPolicy(p: string) {
  const errors: string[] = [];
  if (p.length < config.security.minPasswordLength) errors.push(`at least ${config.security.minPasswordLength} characters`);
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) errors.push('must contain letters and digits');
  if (errors.length) throw badRequest('password does not meet policy', errors);
}

export default r;
