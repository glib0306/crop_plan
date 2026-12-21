/**
 * Client for the local Python AI service plus the asynchronous job registry.
 * The AI service listens on loopback only; browsers never reach it directly (SRS 10).
 */
import * as crypto from 'crypto';
import * as http from 'http';
import { URL } from 'url';
import { config } from '../config';
import { db } from '../db';
import { HttpError } from '../http';
import { broadcast } from './ws';

export function callAi<T = any>(path: string, body?: any, timeoutMs = config.ai.timeoutMs): Promise<T> {
  const url = new URL(path, config.ai.url);
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {},
      timeout: timeoutMs,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let parsed: any;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reject(new HttpError(502, 'AI service returned invalid JSON')); }
        if ((res.statusCode || 500) >= 400) return reject(new HttpError(res.statusCode === 400 ? 400 : 502, parsed.error || 'AI service error', parsed.details));
        resolve(parsed as T);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => reject(new HttpError(503, `local AI service unavailable (${e.message}); start ai-service`)));
    if (payload) req.write(payload);
    req.end();
  });
}

export interface AiResult {
  model_code: string;
  model_version: string;
  result: any;
  confidence: number | null;
  uncertainty: string | null;
  explanation: any;
  missing_inputs?: string[];
}

/**
 * Persist one inference as a prediction and a PENDING recommendation (SRS 9.5).
 * Recommendations never modify approved layouts; a person must review them.
 */
export async function recordRecommendation(orgId: number | null, userId: number, task: string, inputRefs: any, input: any, out: AiResult) {
  const mv = await db.query<any[]>(
    'SELECT v.id FROM ai_model_versions v JOIN ai_models m ON m.id = v.model_id WHERE m.code = ? AND v.version = ? LIMIT 1',
    [out.model_code, out.model_version]);
  const p = await db.query<any>(
    `INSERT INTO ai_predictions (organization_id, model_version_id, task, input_refs, input_data, output_data, confidence, requested_by, created_by)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [orgId, mv.length ? mv[0].id : null, task, JSON.stringify(inputRefs), JSON.stringify(input), JSON.stringify(out),
      out.confidence, userId, userId]);
  const uid = 'rec_' + crypto.randomBytes(9).toString('hex');
  if (orgId) {
    await db.query(
      `INSERT INTO ai_recommendations (organization_id, prediction_id, recommendation_uid, model_code, model_version, task, input_refs, result,
                                       confidence, uncertainty, explanation, approval_status, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?, 'pending', ?)`,
      [orgId, p.insertId, uid, out.model_code, out.model_version, task, JSON.stringify(inputRefs), JSON.stringify(out.result),
        out.confidence, out.uncertainty, JSON.stringify(out.explanation), userId]);
  }
  return {
    recommendation_id: orgId ? uid : null, prediction_id: p.insertId, model: out.model_code, model_version: out.model_version,
    executed_at: new Date().toISOString(), approval_status: orgId ? 'pending' : 'not_recorded',
    input_refs: inputRefs, result: out.result, confidence: out.confidence, uncertainty: out.uncertainty,
    explanation: out.explanation, missing_inputs: out.missing_inputs || [],
  };
}

// ------------------------------------------------------------------ jobs
export interface Job { uid: string; task: string; status: 'queued' | 'running' | 'succeeded' | 'failed'; orgId: number | null; result?: any; error?: string }
const jobs = new Map<string, Job>();

/** Run work in the background, persist status, and push updates over WebSocket. */
export async function startJob(orgId: number | null, userId: number, task: string, input: any, work: () => Promise<any>): Promise<Job> {
  const uid = 'job_' + crypto.randomBytes(9).toString('hex');
  const job: Job = { uid, task, status: 'queued', orgId };
  jobs.set(uid, job);
  if (orgId) {
    await db.query(`INSERT INTO ai_optimization_jobs (organization_id, job_uid, task, status, input_data, created_by) VALUES (?,?,?,'queued',?,?)`,
      [orgId, uid, task, JSON.stringify(input), userId]);
  }
  setImmediate(async () => {
    const update = async (fields: Partial<Job>) => {
      Object.assign(job, fields);
      broadcast(orgId, { type: 'job', job: { uid, task, status: job.status, error: job.error } });
      if (orgId) {
        await db.query(`UPDATE ai_optimization_jobs SET status = ?, result = ?, ${job.status === 'running' ? 'started_at' : 'finished_at'} = UTC_TIMESTAMP(),
                        updated_at = UTC_TIMESTAMP() WHERE job_uid = ?`,
          [job.status, job.result === undefined ? (job.error ? JSON.stringify({ error: job.error }) : null) : JSON.stringify(job.result), uid]).catch(() => undefined);
      }
    };
    try {
      await update({ status: 'running' });
      const result = await work();
      await update({ status: 'succeeded', result });
    } catch (e) {
      await update({ status: 'failed', error: (e as Error).message });
    }
  });
  return job;
}

export async function getJob(uid: string, orgId: number | null): Promise<any> {
  const j = jobs.get(uid);
  if (j && (orgId == null || j.orgId === orgId)) return j;
  const rows = await db.query<any[]>('SELECT job_uid AS uid, task, status, result, started_at, finished_at FROM ai_optimization_jobs WHERE job_uid = ? AND (? IS NULL OR organization_id = ?)', [uid, orgId, orgId]);
  if (!rows.length) return null;
  return { ...rows[0], result: rows[0].result ? JSON.parse(rows[0].result) : null };
}
