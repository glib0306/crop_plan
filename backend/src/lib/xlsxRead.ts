/**
 * Minimal .xlsx reader for data import (FR-033). No dependencies: the workbook is unzipped
 * with lib/unzip (size-guarded) and the sheet XML is read with small regular expressions,
 * which is enough for the cell XML Excel, LibreOffice and this system's own writer produce.
 *
 * Supported: shared strings, inline strings, numbers, booleans, formula cached values,
 * date cells (built-in date formats 14-22 and 45-47, or custom formats containing d/m/y)
 * returned as YYYY-MM-DD (or YYYY-MM-DD HH:MM when there is a time part).
 * Not supported: .xls (binary), encrypted workbooks, the 1904 date system (rejected).
 */
import { unzip } from './unzip';

export interface Sheet { name: string; rows: (string | number | boolean | null)[][] }

const MAX_ROWS = 50000, MAX_COLS = 200;

function decode(s: string) {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_m, e: string) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'"
      : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
}
/** Text of all <t> runs inside an element (rich text has several). */
const textOf = (xml: string) => { let out = ''; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g; let m; while ((m = re.exec(xml))) out += decode(m[1] || ''); return out; };
const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? decode(m[1]) : null; };

function colIndex(ref: string) {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Excel serial (1900 system, with its 1900-02-29 bug) to ISO date or date-time. */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400000); // 25569 = 1970-01-01
  const iso = new Date(ms).toISOString();
  return serial % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
}

export function readXlsx(buf: Buffer, opts: { sheet?: string } = {}): Sheet[] {
  const files = unzip(buf, { maxTotal: 150 * 1024 * 1024, only: (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n) });
  const get = (n: string) => { const f = files.find((x) => x.name === n); return f ? f.data.toString('utf8') : null; };
  const wb = get('xl/workbook.xml');
  if (!wb) throw new RangeError('not an .xlsx workbook (xl/workbook.xml missing)');
  if (/date1904="(1|true)"/.test(wb)) throw new RangeError('workbooks using the 1904 date system are not supported; save with the 1900 date system');
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const target: Record<string, string> = {};
  for (const m of rels.match(/<Relationship\b[^>]*>/g) || []) { const id = attr(m, 'Id'), t = attr(m, 'Target'); if (id && t) target[id] = t.replace(/^\/?(xl\/)?/, 'xl/'); }

  const shared: string[] = [];
  const sst = get('xl/sharedStrings.xml');
  if (sst) for (const si of sst.match(/<si>[\s\S]*?<\/si>|<si\/>/g) || []) shared.push(textOf(si));

  // which style indexes are dates
  const dateStyles = new Set<number>();
  const styles = get('xl/styles.xml');
  if (styles) {
    const custom: Record<number, string> = {};
    for (const m of styles.match(/<numFmt\b[^>]*>/g) || []) custom[Number(attr(m, 'numFmtId'))] = attr(m, 'formatCode') || '';
    const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
    ((xfs && xfs[1].match(/<xf\b[^>]*>/g)) || []).forEach((xf, i) => {
      const id = Number(attr(xf, 'numFmtId') || 0);
      const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
      if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (custom[id] && /[dy]/i.test(code))) dateStyles.add(i);
    });
  }

  const sheets: Sheet[] = [];
  for (const m of wb.match(/<sheet\b[^>]*>/g) || []) {
    const name = attr(m, 'name') || 'Sheet', rid = attr(m, 'r:id');
    if (opts.sheet && name !== opts.sheet) continue;
    const xml = rid && target[rid] ? get(target[rid]) : null;
    if (!xml) continue;
    const rows: Sheet['rows'] = [];
    for (const rm of xml.match(/<row\b[^>]*>[\s\S]*?<\/row>|<row\b[^>]*\/>/g) || []) {
      const rnum = Number(attr(rm, 'r')) || rows.length + 1;
      if (rnum > MAX_ROWS) throw new RangeError(`sheet "${name}" has more than ${MAX_ROWS} rows`);
      const row: Sheet['rows'][number] = [];
      for (const cm of rm.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g) || []) {
        const open = /<c\b[^>]*>/.exec(cm)![0];
        const ref = attr(open, 'r');
        const ci = ref ? colIndex(ref) : row.length;
        if (ci >= MAX_COLS) throw new RangeError(`sheet "${name}" has more than ${MAX_COLS} columns`);
        const t = attr(open, 't'), s = Number(attr(open, 's') || -1);
        const vm = /<v>([\s\S]*?)<\/v>/.exec(cm);
        const v = vm ? decode(vm[1]) : null;
        let val: string | number | boolean | null = null;
        if (t === 's') val = v != null ? shared[Number(v)] ?? null : null;
        else if (t === 'inlineStr') val = textOf(cm);
        else if (t === 'str') val = v;
        else if (t === 'b') val = v === '1';
        else if (t === 'e') val = null; // #DIV/0! etc. are treated as empty; the importer's validation reports the row
        else if (v != null && v !== '') { const n = Number(v); val = dateStyles.has(s) && isFinite(n) ? excelDate(n) : n; }
        row[ci] = typeof val === 'string' ? val.trim() : val;
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
      rows[rnum - 1] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name, rows });
  }
  if (opts.sheet && !sheets.length) throw new RangeError(`sheet "${opts.sheet}" not found`);
  return sheets;
}

/** First non-empty row as header (lower-cased, trimmed); following rows as objects, empty rows skipped. */
export function sheetToObjects(sheet: Sheet): { header: string[]; rows: Record<string, any>[] } {
  const start = sheet.rows.findIndex((r) => r.some((c) => c != null && c !== ''));
  if (start < 0) return { header: [], rows: [] };
  const header = sheet.rows[start].map((h) => String(h == null ? '' : h).trim().toLowerCase());
  const rows: Record<string, any>[] = [];
  for (const r of sheet.rows.slice(start + 1)) {
    if (!r.some((c) => c != null && c !== '')) continue;
    const o: Record<string, any> = {};
    header.forEach((h, i) => { if (h && r[i] != null && r[i] !== '') o[h] = r[i]; });
    rows.push(o);
  }
  return { header, rows };
}
