import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, CardContent, Chip, IconButton, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable } from './ui';

export type SubjectType = 'greenhouse' | 'hydroponic_system' | 'aquaponic_system' | 'vertical_facility';
const MODULE: Record<SubjectType, string> = { greenhouse: 'greenhouses', hydroponic_system: 'hydroponics', aquaponic_system: 'aquaponics', vertical_facility: 'vertical' };

const PARAMS: Record<string, { label: string; unit: string }> = {
  air_temp_c: { label: 'Air temp', unit: '°C' }, rh_pct: { label: 'RH', unit: '%' }, co2_ppm: { label: 'CO₂', unit: 'ppm' },
  ppfd_umol_m2_s: { label: 'PPFD', unit: 'µmol/m²/s' }, water_temp_c: { label: 'Water temp', unit: '°C' }, ph: { label: 'pH', unit: '' },
  ec_ms_cm: { label: 'EC', unit: 'mS/cm' }, do_mg_l: { label: 'DO', unit: 'mg/L' }, tan_mg_l: { label: 'TAN', unit: 'mg/L' },
  nitrite_mg_l: { label: 'NO₂⁻', unit: 'mg/L' }, nitrate_mg_l: { label: 'NO₃⁻', unit: 'mg/L' },
};
/** Which measurements each kind of system is normally logged with. */
const FIELDS: Record<SubjectType, string[]> = {
  greenhouse: ['air_temp_c', 'rh_pct', 'co2_ppm', 'ppfd_umol_m2_s', 'ph', 'ec_ms_cm'],
  hydroponic_system: ['ph', 'ec_ms_cm', 'water_temp_c', 'do_mg_l', 'air_temp_c', 'rh_pct'],
  aquaponic_system: ['ph', 'water_temp_c', 'do_mg_l', 'tan_mg_l', 'nitrite_mg_l', 'nitrate_mg_l', 'ec_ms_cm'],
  vertical_facility: ['air_temp_c', 'rh_pct', 'co2_ppm', 'ppfd_umol_m2_s', 'ph', 'ec_ms_cm'],
};

const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const show = (v: any) => (v == null ? '–' : String(Number(v)));
const range = (l: [number | null, number | null]) => (l[0] != null && l[1] != null ? `${l[0]}–${l[1]}` : l[0] != null ? `≥ ${l[0]}` : `≤ ${l[1]}`);

export default function EnvironmentPanel({ subjectType, subjectId, name }: { subjectType: SubjectType; subjectId: number; name: string }) {
  const { can } = useAuth();
  const mod = MODULE[subjectType];
  const fields = FIELDS[subjectType];
  const [rows, setRows] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [days, setDays] = useState(30);
  const [form, setForm] = useState<any>({ recorded_at: nowLocal() });
  const [msg, setMsg] = useState<{ sev: 'success' | 'warning'; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = `subject_type=${subjectType}&subject_id=${subjectId}`;
  const load = () => {
    api(`/environment-records?${q}`).then(setRows).catch((e) => setError(errorText(e)));
    api(`/environment-records/summary?${q}&days=${days}`).then(setSummary).catch((e) => setError(errorText(e)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setMsg(null); setError(null); load(); }, [subjectType, subjectId, days]);

  const save = async () => {
    setError(null); setMsg(null);
    const body: any = { subject_type: subjectType, subject_id: subjectId, recorded_at: form.recorded_at, notes: form.notes || undefined };
    for (const k of fields) if (form[k] !== undefined && form[k] !== '') body[k] = Number(form[k]);
    try {
      const r = await api('/environment-records', { body });
      setMsg(r.out_of_range.length ? { sev: 'warning', text: `Saved, outside target: ${r.out_of_range.join('; ')}. Check and correct manually; CLIS does not operate equipment.` } : { sev: 'success', text: 'Saved; all values within target.' });
      setForm({ recorded_at: nowLocal() });
      load();
    } catch (e) { setError(errorText(e)); }
  };
  const del = async (rec: any) => {
    if (!window.confirm('Delete this reading?')) return;
    try { await api(`/environment-records/${rec.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };

  const limits: Record<string, [number | null, number | null]> = (summary && summary.limits && summary.limits.limits) || {};
  const shownCols = Array.from(new Set([...fields, ...(summary ? summary.parameters : [])]));

  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Environment & water quality: {name}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Manual readings checked against targets{summary && summary.limits ? ` (${summary.limits.source})` : ''}. Out-of-range values are flagged for a person to act on.</Typography>
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      {msg && <Alert severity={msg.sev} sx={{ mb: 1 }}>{msg.text}</Alert>}
      {can(`${mod}.create`) && <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1, mb: 2 }}>
        <TextField size="small" type="datetime-local" label="Recorded at" InputLabelProps={{ shrink: true }} value={form.recorded_at} onChange={(e) => setForm({ ...form, recorded_at: e.target.value })} />
        {fields.map((k) => <TextField key={k} size="small" type="number" label={`${PARAMS[k].label}${PARAMS[k].unit ? ` (${PARAMS[k].unit})` : ''}`}
          helperText={limits[k] ? `target ${range(limits[k])}` : ' '} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />)}
        <TextField size="small" label="Notes" value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        <Button variant="contained" onClick={save} sx={{ alignSelf: 'start' }}>Log reading</Button>
      </Box>}

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant="subtitle2">Daily summary</Typography>
        <TextField select size="small" value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ width: 130 }}>
          {[7, 30, 90, 365].map((d) => <MenuItem key={d} value={d}>last {d} days</MenuItem>)}</TextField>
      </Box>
      <DataTable rows={summary ? summary.daily : []} empty="No readings in this period."
        cols={[{ key: 'day', label: 'Day', render: (d) => String(d.day).slice(0, 10) }, { key: 'readings', label: 'Readings', align: 'right' },
          { key: 'flagged', label: 'Flagged', align: 'right', render: (d) => d.flagged ? <Chip size="small" color="warning" label={d.flagged} /> : 0 },
          ...(summary ? summary.parameters : []).map((p: string) => ({ key: p, label: PARAMS[p] ? PARAMS[p].label : p, align: 'right' as const,
            render: (d: any) => d[p] && d[p].mean != null ? <span title={`min ${show(d[p].min)}, max ${show(d[p].max)}`}>{show(d[p].mean)}<Typography component="span" variant="caption" color="text.secondary"> ({show(d[p].min)}–{show(d[p].max)})</Typography></span> : '–' }))]} />

      <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Readings</Typography>
      <DataTable rows={rows.slice(0, 200)} empty="No readings yet."
        cols={[{ key: 'recorded_at', label: 'When', render: (r) => String(r.recorded_at).replace('T', ' ').slice(0, 16) },
          ...shownCols.map((k) => ({ key: k, label: PARAMS[k] ? PARAMS[k].label : k, align: 'right' as const,
            render: (r: any) => <span style={{ color: r.out_of_range.some((f: string) => f.startsWith(k + ' ')) ? '#C62828' : undefined }}>{show(r[k])}</span> })),
          { key: 'out_of_range', label: 'Flags', render: (r) => r.out_of_range.length ? <Typography variant="caption" color="warning.main">{r.out_of_range.join('; ')}</Typography> : '' },
          { key: '_d', label: '', align: 'right', render: (r) => can(`${mod}.delete`) ? <IconButton size="small" aria-label="delete reading" onClick={() => del(r)}><DeleteIcon fontSize="small" /></IconButton> : null }]} />
    </CardContent></Card>
  );
}
