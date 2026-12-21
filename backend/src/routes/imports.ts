/**
 * Spreadsheet import helper (FR-033). Parses an uploaded .xlsx into rows and returns them;
 * nothing is written here. Each module's own import endpoint then validates the rows as a
 * whole and inserts them, with its own permission check and audit record.
 */
import { Router } from 'express';
import { badRequest, validate } from '../http';
import { readXlsx, sheetToObjects } from '../lib/xlsxRead';

const r = Router();

r.post('/xlsx', (req, res) => {
  const d = validate<any>(req.body, { data_base64: { type: 'string', required: true, maxLength: 25_000_000 }, sheet: { type: 'string', maxLength: 64 } });
  const buf = Buffer.from(d.data_base64, 'base64');
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) throw badRequest('not an .xlsx file (.xls and .csv are not read here; use CSV import for .csv)');
  let sheets;
  try { sheets = readXlsx(buf); } catch (e: any) { throw badRequest(`could not read the workbook: ${e.message}`); }
  if (!sheets.length) throw badRequest('the workbook has no sheets');
  const chosen = d.sheet ? sheets.find((s) => s.name === d.sheet) : sheets[0];
  if (!chosen) throw badRequest(`sheet "${d.sheet}" not found`);
  const { header, rows } = sheetToObjects(chosen);
  res.json({ data: { sheets: sheets.map((s) => s.name), sheet: chosen.name, header, rows, row_count: rows.length } });
});

export default r;
