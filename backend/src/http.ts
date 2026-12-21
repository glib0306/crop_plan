import { NextFunction, Request, RequestHandler, Response } from 'express';

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: any) {
    super(message);
  }
}

export const badRequest = (m: string, d?: any) => new HttpError(400, m, d);
export const notFound = (what = 'resource') => new HttpError(404, `${what} not found`);
export const forbidden = (m = 'forbidden') => new HttpError(403, m);

/** Wrap async route handlers so rejections reach the error middleware (Express 4). */
export const ah = (fn: (req: Request, res: Response, next: NextFunction) => Promise<any>): RequestHandler =>
  (req, res, next) => { fn(req, res, next).catch(next); };

// --------------------------------------------------------------- validation
type Rule = {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'date';
  required?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  enum?: readonly string[];
  pattern?: RegExp;
};
export type Schema = Record<string, Rule>;

/**
 * Validate and pick only declared fields (unknown fields are dropped, which also
 * stops mass-assignment of columns such as organization_id).
 */
export function validate<T = Record<string, any>>(body: any, schema: Schema, partial = false): T {
  const out: Record<string, any> = {};
  const errors: string[] = [];
  const src = body && typeof body === 'object' ? body : {};
  for (const [k, r] of Object.entries(schema)) {
    let v = src[k];
    if (v === undefined || v === null || v === '') {
      if (r.required && !partial) errors.push(`${k} is required`);
      else if ((v === null || v === '') && r.required) errors.push(`${k} cannot be cleared`);
      else if (v === null || v === '') out[k] = null;
      continue;
    }
    switch (r.type) {
      case 'string':
        if (typeof v !== 'string') { errors.push(`${k} must be a string`); continue; }
        v = v.trim();
        if (v.length > (r.maxLength || 191)) errors.push(`${k} is longer than ${r.maxLength || 191} characters`);
        if (r.pattern && !r.pattern.test(v)) errors.push(`${k} has an invalid format`);
        break;
      case 'number':
      case 'integer':
        v = Number(v);
        if (!isFinite(v)) { errors.push(`${k} must be a number`); continue; }
        if (r.type === 'integer' && !Number.isInteger(v)) errors.push(`${k} must be an integer`);
        if (r.min != null && v < r.min) errors.push(`${k} must be >= ${r.min}`);
        if (r.max != null && v > r.max) errors.push(`${k} must be <= ${r.max}`);
        break;
      case 'boolean':
        if (typeof v !== 'boolean') { errors.push(`${k} must be true or false`); continue; }
        break;
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) errors.push(`${k} must be a date YYYY-MM-DD`);
        break;
      case 'object':
        if (typeof v !== 'object' || Array.isArray(v)) errors.push(`${k} must be an object`);
        break;
      case 'array':
        if (!Array.isArray(v)) errors.push(`${k} must be an array`);
        break;
    }
    if (r.enum && r.enum.indexOf(v) < 0) errors.push(`${k} must be one of: ${r.enum.join(', ')}`);
    out[k] = v;
  }
  if (errors.length) throw badRequest('validation failed', errors);
  return out as T;
}

export function pagination(req: Request) {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 500);
  const page = Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1);
  return { limit, offset: (page - 1) * limit, page };
}

export function idParam(req: Request, name = 'id'): number {
  const v = Number(req.params[name]);
  if (!Number.isInteger(v) || v <= 0) throw badRequest(`invalid ${name}`);
  return v;
}

/** Optional positive-integer query parameter (an id or a year): null when absent, 400 when not a positive integer. */
export function queryId(req: Request, name: string): number | null {
  const raw = req.query[name];
  if (raw == null || raw === '') return null;
  const v = Number(raw);
  if (!Number.isInteger(v) || v <= 0) throw badRequest(`invalid ${name}`);
  return v;
}
