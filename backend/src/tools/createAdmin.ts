/**
 * Create (or reset) the first super administrator.
 *   npm run create-admin -- <username> "<full name>"
 * The password is read from the CLIS_ADMIN_PASSWORD environment variable so it
 * never appears in shell history or process listings.
 */
import * as bcrypt from 'bcryptjs';
import { config } from '../config';
import { closePool, db } from '../db';

async function main() {
  const [username, fullName] = process.argv.slice(2);
  const password = process.env.CLIS_ADMIN_PASSWORD || '';
  if (!username) throw new Error('usage: npm run create-admin -- <username> "<full name>"  (password in CLIS_ADMIN_PASSWORD)');
  if (password.length < config.security.minPasswordLength || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error(`CLIS_ADMIN_PASSWORD must be at least ${config.security.minPasswordLength} characters with letters and digits`);
  }
  const hash = await bcrypt.hash(password, config.security.bcryptRounds);
  const org = await db.query<any[]>("SELECT id FROM organizations WHERE code = 'DEMO'");
  const orgId = org.length ? org[0].id : null;
  await db.query(
    `INSERT INTO users (organization_id, username, full_name, password_hash, user_category, is_active, is_super_admin, password_changed_at)
     VALUES (?, ?, ?, ?, 'super_admin', 1, 1, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), is_active = 1, is_super_admin = 1, failed_login_count = 0, locked_until = NULL`,
    [orgId, username, fullName || username, hash]);
  await db.query(`INSERT IGNORE INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u, roles r
                  WHERE u.username = ? AND r.code = 'super_admin' AND r.organization_id IS NULL`, [username]);
  // eslint-disable-next-line no-console
  console.log(`super administrator "${username}" is ready (organisation id ${orgId}).`);
}

main().then(() => closePool()).catch((e) => { console.error(e.message); closePool().then(() => process.exit(1)); });
