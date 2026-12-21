/**
 * Generic "form + table" manager used by the production pages (climate, operations, harvest,
 * economics, land, ...). Each field spec maps to one API property; the server validates again.
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import { Box, Button, Card, CardContent, IconButton, MenuItem, TextField, Typography } from '@mui/material';
import React, { useCallback, useEffect, useState, useRef } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Col, DataTable, ErrorNote } from './ui';

export interface FieldSpec {
  k: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'select' | 'textarea';
  options?: (string | { value: any; label: string })[];
  unit?: string;
  required?: boolean;
  default?: any;
}

export const today = () => new Date().toISOString().slice(0, 10);
export const opts = (list: any[], label: (x: any) => string, value = (x: any) => x.id) => list.map((x) => ({ value: value(x), label: label(x) }));

export function FieldInput({ f, form, setForm }: { f: FieldSpec; form: any; setForm: (v: any) => void }) {
  const v = form[f.k];
  const label = f.unit ? `${f.label} (${f.unit})` : f.label;
  const set = (val: any) => setForm({ ...form, [f.k]: val });
  if (f.type === 'select') {
    return (
      <TextField select size="small" label={label} required={f.required} value={v ?? ''} onChange={(e) => set(e.target.value === '' ? undefined : e.target.value)}>
        {!f.required && <MenuItem value="">(none)</MenuItem>}
        {(f.options || []).map((o) => {
          const op = typeof o === 'string' ? { value: o, label: o.replace(/_/g, ' ') } : o;
          return <MenuItem key={String(op.value)} value={op.value}>{op.label}</MenuItem>;
        })}
      </TextField>
    );
  }
  if (f.type === 'number') {
    return <TextField size="small" type="number" label={label} required={f.required} value={v ?? ''} inputProps={{ step: 'any' }}
      onChange={(e) => set(e.target.value === '' ? undefined : Number(e.target.value))} />;
  }
  if (f.type === 'date') {
    return <TextField size="small" type="date" label={label} required={f.required} InputLabelProps={{ shrink: true }} value={v ?? ''} onChange={(e) => set(e.target.value || undefined)} />;
  }
  return <TextField size="small" label={label} required={f.required} value={v ?? ''} multiline={f.type === 'textarea'} minRows={f.type === 'textarea' ? 2 : undefined}
    onChange={(e) => set(e.target.value === '' ? undefined : e.target.value)} />;
}

const defaults = (fields: FieldSpec[]) => Object.fromEntries(fields.filter((f) => f.default !== undefined).map((f) => [f.k, f.default]));

/**
 * List endpoint + create form. `list` is the GET path (with query); `create` the POST path.
 * `fixed` values are merged into every create body (e.g. the parent id).
 * `update` (the PUT path for a row) adds an edit button that loads the row into the form;
 * `editFields` overrides which fields can be edited (default: all of `fields`).
 */
export function RecordManager({ title, list, create, remove, update, editFields, fields, cols, perm, fixed, note, onSelect, reloadKey, actions, onRows }: {
  title: string; list: string | null; create?: string; remove?: (row: any) => string; update?: (row: any) => string; editFields?: FieldSpec[]; fields: FieldSpec[]; cols: Col<any>[];
  perm: string; fixed?: Record<string, any>; note?: string; onSelect?: (row: any) => void; reloadKey?: any;
  actions?: (row: any, reload: () => void) => React.ReactNode;
  /** Called with the loaded rows after every (re)load, e.g. for summary tiles. */
  onRows?: (rows: any[]) => void;
}) {
  const { can } = useAuth();
  const module = perm.split('.')[0];
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState<any>(defaults(fields));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const shown = editing ? (editFields || fields) : fields;

  const load = useCallback(() => {
    if (!list) { setRows([]); return; }
    api(list).then((r) => setRows(Array.isArray(r) ? r : [])).catch((e) => setError(errorText(e)));
  }, [list]);
  useEffect(() => { load(); }, [load, reloadKey]);
  const onRowsRef = useRef(onRows);
  onRowsRef.current = onRows;
  useEffect(() => { if (onRowsRef.current) onRowsRef.current(rows); }, [rows]);

  const save = async () => {
    setError(null); setBusy(true);
    try {
      if (editing && update) {
        // send every editable field; cleared fields go as null so the server clears them
        const body = Object.fromEntries((editFields || fields).map((f) => [f.k, form[f.k] === undefined ? null : form[f.k]]));
        await api(update(editing), { method: 'PUT', body });
        setEditing(null);
      } else await api(create || (list || '').split('?')[0], { body: { ...form, ...(fixed || {}) } });
      setForm(defaults(fields));
      load();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const del = async (row: any) => {
    if (!remove || !window.confirm('Delete this record?')) return;
    try { await api(remove(row), { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };

  const startEdit = (row: any) => {
    setError(null); setEditing(row);
    setForm(Object.fromEntries((editFields || fields).map((f) => {
      const v = row[f.k];
      return [f.k, v == null ? undefined : f.type === 'date' ? String(v).slice(0, 10) : f.type === 'number' ? Number(v) : v];
    })));
  };
  const cancelEdit = () => { setEditing(null); setForm(defaults(fields)); };
  const canEdit = !!update && can(`${module}.edit`);

  const allCols: Col<any>[] = [...cols];
  if (actions || canEdit || (remove && can(`${module}.delete`))) {
    allCols.push({ key: '_actions', label: '', align: 'right', render: (r) => (
      <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
        {actions && actions(r, load)}
        {canEdit && <IconButton size="small" aria-label="edit" onClick={() => startEdit(r)}><EditIcon fontSize="small" /></IconButton>}
        {remove && can(`${module}.delete`) && <IconButton size="small" aria-label="delete" onClick={() => del(r)}><DeleteIcon fontSize="small" /></IconButton>}
      </Box>) });
  }

  return (
    <Card variant="outlined" sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{title}</Typography>
        {note && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{note}</Typography>}
        <ErrorNote error={error} />
        {(editing ? canEdit : can(perm)) && list !== null && (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 1, mb: 1.5, alignItems: 'start', ...(editing ? { p: 1, bgcolor: '#FFF8E1', borderRadius: 1 } : {}) }}>
            {editing && <Typography variant="body2" sx={{ gridColumn: '1 / -1', fontWeight: 600 }}>Editing {editing.name || editing.code || `#${editing.id}`}</Typography>}
            {shown.map((f) => <FieldInput key={f.k} f={f} form={form} setForm={setForm} />)}
            <Button variant="contained" onClick={save} disabled={busy}>{editing ? 'Save changes' : 'Add'}</Button>
            {editing && <Button onClick={cancelEdit}>Cancel</Button>}
          </Box>
        )}
        {list === null ? <Typography variant="body2" color="text.secondary">Select a parent record first.</Typography>
          : <DataTable rows={rows} cols={allCols} onRowClick={onSelect} />}
      </CardContent>
    </Card>
  );
}

/** Farms and allocations used as pickers on many pages. */
export function useFarmsAndAllocations() {
  const [farms, setFarms] = useState<any[]>([]);
  const [allocations, setAllocations] = useState<any[]>([]);
  useEffect(() => {
    api('/farms?limit=200').then(setFarms).catch(() => undefined);
    api('/crop-allocations').then(setAllocations).catch(() => undefined);
  }, []);
  return { farms, allocations, farmOpts: opts(farms, (f) => f.name), allocOpts: opts(allocations, allocLabel) };
}

export const allocLabel = (a: any) => `#${a.id} ${a.crop_name || ''}${a.field_name ? ' · ' + a.field_name : ''}${a.planting_date ? ' · ' + String(a.planting_date).slice(0, 10) : ''}`;

/** Small selector bar used to pick the parent record of a child table. */
export function Picker({ label, value, onChange, options, width = 320 }: { label: string; value: any; onChange: (v: any) => void; options: { value: any; label: string }[]; width?: number }) {
  return (
    <TextField select size="small" label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} sx={{ minWidth: width, mb: 2 }}>
      <MenuItem value="">(choose)</MenuItem>
      {options.map((o) => <MenuItem key={String(o.value)} value={o.value}>{o.label}</MenuItem>)}
    </TextField>
  );
}

export const dateCol = (key: string, label: string): Col<any> => ({ key, label, render: (r) => (r[key] ? String(r[key]).slice(0, 10) : '–') });
export const numCol = (key: string, label: string, dp = 2): Col<any> => ({ key, label, align: 'right',
  render: (r) => (r[key] == null ? '–' : Number(r[key]).toLocaleString(undefined, { maximumFractionDigits: dp })) });
