/**
 * User administration, RBAC and backup listing checks that need no database:
 * authentication gates on the new endpoints, the forced password change and backup folder listing.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as request from 'supertest';
import { createApp } from '../src/app';
import { hasPermission, requireAuth } from '../src/middleware/auth';
import { listBackups } from '../src/routes/admin';

const app = createApp();

describe('new administration endpoints need a session', () => {
  test.each([
    ['get', '/api/v1/auth/sessions'], ['put', '/api/v1/auth/profile'], ['delete', '/api/v1/auth/sessions/5'],
    ['get', '/api/v1/users/roles'], ['get', '/api/v1/users/permissions'], ['post', '/api/v1/users/roles'], ['put', '/api/v1/users/roles/3'],
    ['get', '/api/v1/users/sessions'], ['put', '/api/v1/users/7/roles'], ['post', '/api/v1/users/7/reset-password'],
    ['post', '/api/v1/audit/export-event'], ['get', '/api/v1/backups'], ['get', '/api/v1/reports/land_utilization'],
    ['get', '/api/v1/system/status'],
  ])('%s %s -> 401', async (method, url) => {
    const r = await (request(app) as any)[method](url).send({});
    expect(r.status).toBe(401);
  });
});

describe('forced password change', () => {
  const user = { id: 1, username: 'u', fullName: 'U', organizationId: 1, isSuperAdmin: false, permissions: new Set<string>(['farms.view']), roles: ['farmer'], mustChangePassword: true };
  const run = (url: string) => new Promise<any>((resolve) => requireAuth({ user, originalUrl: url } as any, {} as any, resolve));

  test('blocks everything outside /auth until the password is changed', async () => {
    const err = await run('/api/v1/farms');
    expect(err && err.status).toBe(403);
    expect(String(err.message)).toMatch(/password change required/);
  });
  test('allows the auth endpoints needed to change it', async () => {
    expect(await run('/api/v1/auth/change-password')).toBeUndefined();
    expect(await run('/api/v1/auth/profile')).toBeUndefined();
  });
  test('a normal user passes', async () => {
    const ok = await new Promise<any>((resolve) => requireAuth({ user: { ...user, mustChangePassword: false }, originalUrl: '/api/v1/farms' } as any, {} as any, resolve));
    expect(ok).toBeUndefined();
  });
  test('permission checks: super admin holds all, others only theirs', () => {
    expect(hasPermission(user, 'farms.view')).toBe(true);
    expect(hasPermission(user, 'users.manage_users')).toBe(false);
    expect(hasPermission({ ...user, isSuperAdmin: true }, 'settings.manage_settings')).toBe(true);
    expect(hasPermission(undefined, 'farms.view')).toBe(false);
  });
});

describe('backup listing', () => {
  test('lists the folders and .7z files backup.ps1 writes, newest first, and checks contents', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clis-bk-'));
    try {
      const good = path.join(dir, '20261217-020000');
      fs.mkdirSync(good);
      fs.writeFileSync(path.join(good, 'clis_database.sql'), 'x'.repeat(100));
      fs.writeFileSync(path.join(good, 'SHA256SUMS.txt'), 'abc  clis_database.sql');
      const broken = path.join(dir, '20261216-020000');
      fs.mkdirSync(broken);
      fs.writeFileSync(path.join(broken, 'storage-gis.zip'), 'zz');
      fs.writeFileSync(path.join(dir, '20261218-020000.7z'), 'y'.repeat(10));
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
      const list = listBackups(dir);
      expect(list.map((b) => b.name)).toEqual(['20261218-020000.7z', '20261217-020000', '20261216-020000']);
      expect(list[0]).toMatchObject({ encrypted: true, bytes: 10, has_database: null });
      expect(list[1]).toMatchObject({ encrypted: false, has_database: true, has_manifest: true });
      expect(list[1].bytes).toBe(100 + 'abc  clis_database.sql'.length);
      expect(list[2]).toMatchObject({ has_database: false, has_manifest: false });
    } finally {
      fs.rmdirSync(dir, { recursive: true });
    }
  });
  test('a missing folder gives an empty list', () => {
    expect(listBackups(path.join(os.tmpdir(), 'clis-does-not-exist-' + Date.now()))).toEqual([]);
  });
});
