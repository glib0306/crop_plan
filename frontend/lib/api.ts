/** Fetch wrapper for /api/v1: JSON, session cookie, CSRF header and error shaping. */
let csrfToken: string | null = null;
export const setCsrf = (t: string | null) => { csrfToken = t; };

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: string[]) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; raw?: boolean } = {}): Promise<T> {
  const method = opts.method || (opts.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const res = await fetch(`/api/v1${path}`, {
    method, headers, credentials: 'same-origin', body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (opts.raw) {
    if (!res.ok) throw new ApiError(res.status, `request failed (${res.status})`);
    return res as any;
  }
  if (res.status === 204) return undefined as any;
  let json: any = null;
  try { json = await res.json(); } catch { /* non-JSON error */ }
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.href = '/login?next=' + encodeURIComponent(window.location.pathname);
    }
    throw new ApiError(res.status, (json && json.error) || `request failed (${res.status})`, json && json.details);
  }
  return (json && 'data' in json ? json.data : json) as T;
}

export function errorText(e: any): string {
  if (e instanceof ApiError) return e.details && e.details.length ? `${e.message}: ${[].concat(e.details as any).slice(0, 5).join('; ')}` : e.message;
  return (e && e.message) || String(e);
}

export async function download(path: string, filename: string, body?: any) {
  const res: Response = await api(path, { method: body ? 'POST' : 'GET', body, raw: true });
  const blob = await res.blob();
  saveBlob(blob, filename);
}

export function saveBlob(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}

export const fmt = {
  area(m2: number | null | undefined, units: 'metric' | 'imperial' = 'metric') {
    if (m2 == null) return '–';
    const v = Number(m2);
    if (units === 'imperial') return v >= 4046.86 ? `${(v / 4046.8564224).toFixed(2)} ac` : `${(v / 0.09290304).toFixed(0)} ft²`;
    return v >= 10000 ? `${(v / 10000).toFixed(2)} ha` : `${v.toFixed(0)} m²`;
  },
  num(v: any, dp = 0) { return v == null ? '–' : Number(v).toLocaleString(undefined, { maximumFractionDigits: dp }); },
};

/** Read a File as base64 (no data: prefix), for JSON uploads of binary files. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('could not read the file'));
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.readAsDataURL(file);
  });
}

/**
 * Read an .xlsx file into header + row objects via the server's parser (FR-033). Nothing is
 * stored; pass the rows to the module's own import endpoint, which validates them as a whole.
 */
export async function readSpreadsheet(file: File, sheet?: string): Promise<{ sheets: string[]; sheet: string; header: string[]; rows: Record<string, any>[]; row_count: number }> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('choose an .xlsx file');
  if (file.size > 18_000_000) throw new Error('file is larger than 18 MB');
  return api('/imports/xlsx', { body: { data_base64: await fileToBase64(file), sheet } });
}
