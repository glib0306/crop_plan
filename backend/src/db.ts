/**
 * MySQL access. Uses the `mysql` driver (supports MySQL 5.6 native password auth).
 * All queries are parameterised (`?` placeholders): never interpolate user input.
 */
import * as mysql from 'mysql';
import { config } from './config';

let pool: mysql.Pool | null = null;

export function getPool(): mysql.Pool {
  if (!pool) {
    pool = mysql.createPool({
      ...config.db,
      charset: 'utf8mb4_unicode_ci',
      timezone: 'Z',
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: false,
      multipleStatements: false,
    });
  }
  return pool;
}

export interface Queryable {
  query<T = any>(sql: string, params?: any[]): Promise<T>;
}

function wrap(conn: mysql.Pool | mysql.PoolConnection): Queryable {
  return {
    query<T>(sql: string, params: any[] = []): Promise<T> {
      return new Promise((resolve, reject) => {
        conn.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows as T)));
      });
    },
  };
}

export const db: Queryable = {
  query: (sql, params) => wrap(getPool()).query(sql, params),
};

/** Run fn inside a transaction (NFR-004). Rolls back on any thrown error. */
export function transaction<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    getPool().getConnection((err, conn) => {
      if (err) return reject(err);
      conn.beginTransaction(async (e) => {
        if (e) { conn.release(); return reject(e); }
        try {
          const result = await fn(wrap(conn));
          conn.commit((ce) => {
            if (ce) return conn.rollback(() => { conn.release(); reject(ce); });
            conn.release();
            resolve(result);
          });
        } catch (fe) {
          conn.rollback(() => { conn.release(); reject(fe); });
        }
      });
    });
  });
}

export async function one<T = any>(q: Queryable, sql: string, params: any[] = []): Promise<T | null> {
  const rows = await q.query<T[]>(sql, params);
  return rows.length ? rows[0] : null;
}

export function closePool(): Promise<void> {
  return new Promise((res) => (pool ? pool.end(() => { pool = null; res(); }) : res()));
}
