/** AI page panels: field picker, allocation optimiser (job), review queue with apply, prediction history (FR-025..031, SRS 9.5). */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, CardContent, Chip, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, LinearProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import React, { useEffect, useRef, useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { today } from './records';
import { DataTable, ErrorNote, NumField } from './ui';

/** Shared rendering of an AI recommendation envelope (SRS 9.5 fields). */
export function Envelope({ r }: { r: any }) {
  return (
    <Box sx={{ display: 'grid', gap: 1, mt: 1 }}>
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
        <Chip size="small" label={`model ${r.model} ${r.model_version}`} />
        <Chip size="small" label={`confidence ${r.confidence != null ? Math.round(r.confidence * 100) + '%' : '–'}`} />
        <Chip size="small" color={r.approval_status === 'pending' ? 'warning' : 'default'} label={r.approval_status} />
        {r.recommendation_id && <Chip size="small" variant="outlined" label={r.recommendation_id} />}
      </Stack>
      {r.uncertainty && <Alert severity="info" sx={{ py: 0 }}>{r.uncertainty}</Alert>}
      {r.missing_inputs && r.missing_inputs.length > 0 && <Alert severity="warning" sx={{ py: 0 }}>Missing inputs: {r.missing_inputs.join(', ')}</Alert>}
      {Array.isArray(r.explanation) && r.explanation.map((e: string, i: number) => <Typography key={i} variant="body2" color="text.secondary">• {e}</Typography>)}
    </Box>
  );
}

/** Farm -> field picker; calls onChange with the field (or null). */
export function FieldPicker({ value, onChange, label = 'Field (uses its soil test, climate and history)' }: { value: number | null; onChange: (fieldId: number | null, field?: any) => void; label?: string }) {
  const [farms, setFarms] = useState<any[]>([]);
  const [farmId, setFarmId] = useState<number | ''>('');
  const [fields, setFields] = useState<any[]>([]);
  useEffect(() => { api('/farms?limit=200').then(setFarms).catch(() => undefined); }, []);
  useEffect(() => { setFields([]); if (farmId) api(`/farms/${farmId}/fields`).then(setFields).catch(() => undefined); }, [farmId]);
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
      <TextField select size="small" label="Farm" value={farmId} onChange={(e) => { setFarmId(Number(e.target.value) || ''); onChange(null); }}>
        <MenuItem value="">(none)</MenuItem>{farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
      <TextField select size="small" label={label} value={value || ''} disabled={!fields.length}
        onChange={(e) => { const id = Number(e.target.value) || null; onChange(id, fields.find((f) => f.id === id)); }}>
        <MenuItem value="">(none: enter values)</MenuItem>{fields.map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField>
    </Box>
  );
}

type Cand = { code: string; price_per_t?: number; cost_per_ha?: number; min_share_pct?: number; max_share_pct?: number };

/** FR-026: runs as a background job; the result is a PENDING recommendation that must be approved before it is applied. */
export function AllocationOptimiser({ crops }: { crops: any[] }) {
  const [form, setForm] = useState<any>({ total_area_m2: 20000, objective: 'gross_margin' });
  const [fieldId, setFieldId] = useState<number | null>(null);
  const [cands, setCands] = useState<Cand[]>([{ code: 'MAIZE', price_per_t: 250, cost_per_ha: 600 }, { code: 'BEAN', price_per_t: 900, cost_per_ha: 500, max_share_pct: 40 }, { code: 'TOMATO', price_per_t: 400, cost_per_ha: 4000, max_share_pct: 20 }]);
  const [job, setJob] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<any>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const poll = (uid: string, tries = 0) => {
    timer.current = setTimeout(async () => {
      try {
        const j = await api(`/ai/jobs/${uid}`);
        setJob(j);
        if ((j.status === 'queued' || j.status === 'running') && tries < 200) poll(uid, tries + 1);
      } catch (e) { setError(errorText(e)); }
    }, tries < 5 ? 700 : 2000);
  };
  const run = async () => {
    setError(null); setJob(null); clearTimeout(timer.current);
    try {
      const body: any = { ...form, crops: cands.filter((c) => c.code), field_id: fieldId || undefined };
      for (const k of ['water_available_m3', 'nitrogen_available_kg', 'et0_mm_day', 'previous_crop']) if (body[k] === '' || body[k] == null) delete body[k];
      const r = await api('/ai/crop-allocation', { body });
      setJob({ uid: r.job_id, status: r.status });
      poll(r.job_id);
    } catch (e) { setError(errorText(e)); }
  };
  const setC = (i: number, patch: Partial<Cand>) => setCands(cands.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const res = job && job.status === 'succeeded' ? job.result : null;
  const name = (code: string) => (crops.find((c) => c.code === code) || {}).common_name || code;
  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={5}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
        <Typography variant="subtitle2">Optimise crop areas (linear programme)</Typography>
        <FieldPicker value={fieldId} onChange={(id, f) => { setFieldId(id); if (f && (f.usable_area_m2 || f.area_m2)) setForm({ ...form, total_area_m2: Number(f.usable_area_m2 || f.area_m2) }); }} />
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
          <NumField form={form} set={setForm} k="total_area_m2" label="Total area" unit="m²" />
          <TextField select size="small" label="Objective" value={form.objective} onChange={(e) => setForm({ ...form, objective: e.target.value })}>
            <MenuItem value="gross_margin">gross margin</MenuItem><MenuItem value="production">production (t)</MenuItem></TextField>
          <NumField form={form} set={setForm} k="water_available_m3" label="Water available" unit="m³/season" />
          <NumField form={form} set={setForm} k="nitrogen_available_kg" label="Nitrogen budget" unit="kg N" />
          <NumField form={form} set={setForm} k="et0_mm_day" label="ET0 (blank = farm records)" unit="mm/day" />
          <TextField select size="small" label="Previous crop (blank = field history)" value={form.previous_crop || ''} onChange={(e) => setForm({ ...form, previous_crop: e.target.value || undefined })}>
            <MenuItem value="">(from field history)</MenuItem>{crops.map((c) => <MenuItem key={c.code} value={c.code}>{c.common_name}</MenuItem>)}</TextField>
        </Box>
        <Typography variant="caption">Candidate crops (price per t, cost per ha, share limits %):</Typography>
        {cands.map((c, i) => <Box key={i} sx={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr .8fr .8fr auto', gap: 0.5 }}>
          <TextField select size="small" value={c.code} onChange={(e) => setC(i, { code: e.target.value })}>{crops.map((x) => <MenuItem key={x.code} value={x.code}>{x.common_name}</MenuItem>)}</TextField>
          <NumField form={c} set={(v) => setC(i, v)} k="price_per_t" label="Price/t" />
          <NumField form={c} set={(v) => setC(i, v)} k="cost_per_ha" label="Cost/ha" />
          <NumField form={c} set={(v) => setC(i, v)} k="min_share_pct" label="Min %" />
          <NumField form={c} set={(v) => setC(i, v)} k="max_share_pct" label="Max %" />
          <IconButton size="small" aria-label="remove crop" onClick={() => setCands(cands.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
        </Box>)}
        <Stack direction="row" spacing={1}>
          <Button size="small" disabled={cands.length >= 30} onClick={() => setCands([...cands, { code: crops[0] ? crops[0].code : '' }])}>+ crop</Button>
          <Button variant="contained" onClick={run} disabled={!cands.length || (job && (job.status === 'queued' || job.status === 'running'))}>Run optimisation</Button>
        </Stack>
        <ErrorNote error={error} />
      </CardContent></Card></Grid>
      <Grid item xs={12} md={7}>
        {job && (job.status === 'queued' || job.status === 'running') && <Card variant="outlined"><CardContent><Typography variant="body2">Job {job.uid}: {job.status}…</Typography><LinearProgress sx={{ mt: 1 }} /></CardContent></Card>}
        {job && job.status === 'failed' && <Alert severity="error">Optimisation failed: {job.error || (job.result && job.result.error) || 'unknown error'}</Alert>}
        {res && <Card variant="outlined"><CardContent>
          {res.result.status === 'optimal' ? <>
            <Typography variant="subtitle2">Proposed allocation ({res.result.objective.replace('_', ' ')} {res.result.objective_value})</Typography>
            <DataTable rows={res.result.allocation.map((a: any) => ({ id: a.crop, ...a }))} cols={[{ key: 'crop', label: 'Crop', render: (a) => name(a.crop) },
              { key: 'area_ha', label: 'ha', align: 'right' }, { key: 'share_pct', label: 'Share %', align: 'right' }, { key: 'objective_per_ha', label: 'Value / ha', align: 'right' },
              { key: 'water_m3', label: 'Water m³', align: 'right' }, { key: 'nitrogen_kg', label: 'N kg', align: 'right' }]} />
            <Typography variant="body2" sx={{ mt: 1 }}>Water {res.result.water_used_m3} m³ · N {res.result.nitrogen_used_kg} kg{res.result.previous_crop ? ` · after ${name(res.result.previous_crop)}` : ''}</Typography>
          </> : <Alert severity="warning">Infeasible: {res.result.reason}</Alert>}
          <Envelope r={res} />
          <Alert severity="info" sx={{ mt: 1 }}>Nothing has been changed. A reviewer must approve this recommendation in the Review queue; it can then be applied as new planned allocations on a field.</Alert>
        </CardContent></Card>}
      </Grid>
    </Grid>
  );
}

function resultSummary(r: any) {
  const x = r.result || {};
  if (r.task === 'yield_prediction') return `${x.yield_t_ha} t/ha predicted (${(x.interval_t_ha || []).join('–')})`;
  if (r.task === 'crop_suitability') return (x.ranking || []).slice(0, 3).map((c: any) => `${c.crop_name} ${c.class}`).join(', ');
  if (r.task === 'crop_allocation') return x.status === 'optimal' ? (x.allocation || []).map((a: any) => `${a.crop} ${a.share_pct}%`).join(', ') : `infeasible: ${x.reason}`;
  if (r.task === 'irrigation') return `every ${x.suggested_interval_days} d, ${x.gross_depth_per_event_mm} mm gross`;
  if (r.task === 'rotation') return ((x.alternatives || [])[0] || { names: [] }).names.join(' → ');
  if (r.task === 'intercropping') return `${x.overall_score}/100 (${x.rating})`;
  return '';
}

/** SRS 9.5 review: uncertainty and explanation shown before the decision; approved allocations can then be applied. */
export function ReviewQueue() {
  const { can } = useAuth();
  const [recs, setRecs] = useState<any[]>([]);
  const [status, setStatus] = useState('pending');
  const [open, setOpen] = useState<string | null>(null);
  const [apply, setApply] = useState<any>(null);
  const [applyForm, setApplyForm] = useState<any>({ planting_date: today() });
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api(`/ai/recommendations${status ? `?status=${status}` : ''}`).then(setRecs).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const review = async (uid: string, decision: string) => {
    const comment = window.prompt(`Comment for ${decision} (recorded with your name)`);
    if (comment === null) return;
    setError(null);
    try { await api(`/ai/recommendations/${uid}/review`, { body: { decision, comment: comment || undefined } }); load(); } catch (e) { setError(errorText(e)); }
  };
  const doApply = async () => {
    setError(null);
    try {
      const r = await api(`/ai/recommendations/${apply.recommendation_uid}/apply`, { body: { field_id: applyForm.field_id || undefined, planting_date: applyForm.planting_date || undefined } });
      setMsg(`Created ${r.allocation_ids.length} planned allocation(s) on field #${r.field_id}. They still need the normal allocation approval.`);
      setApply(null); load();
    } catch (e) { setError(errorText(e)); }
  };
  return (
    <Card variant="outlined"><CardContent>
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center' }}>
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">all</MenuItem>{['pending', 'approved', 'rejected'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
        <Typography variant="caption" color="text.secondary">Click a row to see the explanation and uncertainty before deciding.</Typography>
      </Stack>
      <ErrorNote error={error} />
      {msg && <Alert severity="success" sx={{ mb: 1 }} onClose={() => setMsg(null)}>{msg}</Alert>}
      <DataTable rows={recs.map((r) => ({ id: r.recommendation_uid, ...r }))} empty="No recommendations." onRowClick={(r) => setOpen(open === r.id ? null : r.id)}
        cols={[{ key: 'created_at', label: 'Date', render: (r) => String(r.created_at).slice(0, 16) }, { key: 'task', label: 'Task' },
          { key: 'model_code', label: 'Model', render: (r) => `${r.model_code} ${r.model_version}` },
          { key: 'summary', label: 'Result', render: (r) => <Box>
            <Typography variant="body2">{resultSummary(r)}</Typography>
            <Collapse in={open === r.id}>
              {r.uncertainty && <Alert severity="info" sx={{ py: 0, my: 0.5 }}>{r.uncertainty}</Alert>}
              {(Array.isArray(r.explanation) ? r.explanation : []).map((e: string, i: number) => <Typography key={i} variant="caption" component="div" color="text.secondary">• {e}</Typography>)}
              {r.input_refs && Object.keys(r.input_refs).length > 0 && <Typography variant="caption" component="div">Inputs: {Object.entries(r.input_refs).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join('/') : v}`).join(' · ')}</Typography>}
            </Collapse></Box> },
          { key: 'confidence', label: 'Confidence', align: 'right', render: (r) => (r.confidence != null ? `${Math.round(r.confidence * 100)}%` : '–') },
          { key: 'approval_status', label: 'Status', render: (r) => <Chip size="small" label={r.applied ? 'applied' : r.approval_status} color={r.approval_status === 'approved' ? 'success' : r.approval_status === 'rejected' ? 'error' : 'warning'} /> },
          { key: 'actions', label: '', render: (r) => <Box onClick={(e) => e.stopPropagation()}>
            {r.approval_status === 'pending' && can('ai.approve') && <>
              <Button size="small" color="success" onClick={() => review(r.recommendation_uid, 'approved')}>Approve</Button>
              <Button size="small" color="error" onClick={() => review(r.recommendation_uid, 'rejected')}>Reject</Button></>}
            {r.approval_status === 'approved' && r.task === 'crop_allocation' && !r.applied && r.result && r.result.status === 'optimal' && can('allocations.create') &&
              <Button size="small" variant="outlined" onClick={() => { setApply(r); setApplyForm({ planting_date: today(), field_id: r.input_refs && r.input_refs.field_id }); }}>Apply…</Button>}
            {r.approval_status !== 'pending' && r.review_comment && <Typography variant="caption" color="text.secondary">{r.review_comment}</Typography>}
          </Box> }]} />
      <Dialog open={!!apply} onClose={() => setApply(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Apply approved allocation</DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 1.5, pt: '8px !important' }}>
          <Typography variant="body2">{apply && resultSummary(apply)}</Typography>
          <Typography variant="body2" color="text.secondary">Creates one new allocation per crop with status “planned”. Existing allocations are not changed, the field's usable area is checked, and a recommendation can be applied only once.</Typography>
          {!(apply && apply.input_refs && apply.input_refs.field_id) && <FieldPicker value={applyForm.field_id || null} onChange={(id) => setApplyForm({ ...applyForm, field_id: id || undefined })} label="Field to allocate on" />}
          <TextField size="small" type="date" label="Planting date" InputLabelProps={{ shrink: true }} value={applyForm.planting_date || ''} onChange={(e) => setApplyForm({ ...applyForm, planting_date: e.target.value || undefined })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setApply(null)}>Cancel</Button>
          <Button variant="contained" disabled={!(applyForm.field_id || (apply && apply.input_refs && apply.input_refs.field_id))} onClick={doApply}>Create planned allocations</Button></DialogActions>
      </Dialog>
    </CardContent></Card>
  );
}

const TASKS = ['crop_suitability', 'yield_prediction', 'irrigation', 'rotation', 'intercropping', 'crop_allocation'];

/** FR-031 / FR-035 prediction history with filters and the full stored input and output. */
export function PredictionHistory() {
  const [f, setF] = useState<any>({});
  const [rows, setRows] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => {
    const q = new URLSearchParams({ limit: '200' });
    for (const k of ['task', 'model', 'from', 'to']) if (f[k]) q.set(k, f[k]);
    api(`/ai/predictions?${q.toString()}`).then(setRows).catch((e) => setError(errorText(e)));
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = async (id: number) => { try { setDetail(await api(`/ai/predictions/${id}`)); } catch (e) { setError(errorText(e)); } };
  return (
    <Card variant="outlined"><CardContent>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 1, mb: 1 }}>
        <TextField select size="small" label="Task" value={f.task || ''} onChange={(e) => setF({ ...f, task: e.target.value })}>
          <MenuItem value="">all</MenuItem>{TASKS.map((t) => <MenuItem key={t} value={t}>{t.replace('_', ' ')}</MenuItem>)}</TextField>
        <TextField size="small" label="Model code" value={f.model || ''} onChange={(e) => setF({ ...f, model: e.target.value.toUpperCase() })} />
        <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={f.from || ''} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={f.to || ''} onChange={(e) => setF({ ...f, to: e.target.value })} />
        <Button variant="contained" onClick={load}>Filter</Button>
      </Box>
      <ErrorNote error={error} />
      <DataTable rows={rows} empty="No predictions." onRowClick={(r) => open(r.id)} cols={[
        { key: 'created_at', label: 'Date', render: (r) => String(r.created_at).slice(0, 16) }, { key: 'task', label: 'Task' },
        { key: 'model', label: 'Model', render: (r) => `${r.model || '?'} ${r.model_version || ''}` }, { key: 'summary', label: 'Output (predicted)' },
        { key: 'confidence', label: 'Conf.', align: 'right', render: (r) => (r.confidence != null ? `${Math.round(r.confidence * 100)}%` : '–') },
        { key: 'approval_status', label: 'Review', render: (r) => r.approval_status || '–' }, { key: 'username', label: 'By' }]} />
      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="md" fullWidth>
        <DialogTitle>Prediction #{detail && detail.id} · {detail && detail.task}</DialogTitle>
        <DialogContent>
          {detail && ['input_refs', 'input', 'output'].map((k) => <Box key={k} sx={{ mb: 1 }}>
            <Typography variant="subtitle2">{k.replace('_', ' ')}</Typography>
            <Box component="pre" sx={{ m: 0, p: 1, bgcolor: '#f5f5f5', fontSize: 12, maxHeight: 260, overflow: 'auto' }}>{JSON.stringify(detail[k], null, 1)}</Box>
          </Box>)}
        </DialogContent>
        <DialogActions><Button onClick={() => setDetail(null)}>Close</Button></DialogActions>
      </Dialog>
    </CardContent></Card>
  );
}
