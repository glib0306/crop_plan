import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

/**
 * Repository root = nearest ancestor holding shared/, backend/ and database/ (works from src/ and dist/).
 * database/ matters: the compiled backend/dist/ also contains shared/ and backend/, and stopping there
 * would skip the root .env and put STORAGE_DIR inside dist/.
 */
function findRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    if (['shared', 'backend', 'database'].every((d) => fs.existsSync(path.join(dir, d)))) return dir;
    dir = path.dirname(dir);
  }
  return process.cwd();
}
export const ROOT = findRoot();

dotenv.config({ path: path.join(ROOT, '.env') });

const env = (k: string, d?: string): string => {
  const v = process.env[k];
  if (v == null || v === '') {
    if (d === undefined) throw new Error(`Missing required environment variable ${k}`);
    return d;
  }
  return v;
};

export const config = {
  env: env('NODE_ENV', 'development'),
  /** Bind to loopback by default: only the Next.js server talks to the API directly. */
  host: env('API_HOST', '127.0.0.1'),
  port: parseInt(env('API_PORT', '4000'), 10),
  db: {
    host: env('DB_HOST', '127.0.0.1'),
    port: parseInt(env('DB_PORT', '3306'), 10),
    user: env('DB_USER', 'clis_app'),
    password: env('DB_PASSWORD', ''),
    database: env('DB_NAME', 'clis_database'),
    connectionLimit: parseInt(env('DB_POOL', '10'), 10),
  },
  ai: {
    url: env('AI_SERVICE_URL', 'http://127.0.0.1:5001'),
    timeoutMs: parseInt(env('AI_TIMEOUT_MS', '30000'), 10),
  },
  session: {
    ttlHours: parseInt(env('SESSION_TTL_HOURS', '8'), 10),
    cookieName: 'clis_sid',
    secureCookie: env('COOKIE_SECURE', 'false') === 'true',
  },
  security: {
    maxFailedLogins: parseInt(env('MAX_FAILED_LOGINS', '5'), 10),
    lockMinutes: parseInt(env('LOCK_MINUTES', '15'), 10),
    bcryptRounds: parseInt(env('BCRYPT_ROUNDS', '12'), 10),
    minPasswordLength: 10,
  },
  storageDir: path.resolve(ROOT, env('STORAGE_DIR', 'storage')),
};
