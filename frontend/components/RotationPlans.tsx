/** FR-011 saved multi-year rotation plans and alternative scenarios; FR-012/028 intercropping partners and AI review. */
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, CardContent, Chip, Grid, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable, ErrorNote, NumField } from './ui';

type Seq = (string | null)[];

function CropSelect({ crops, value, onChange, allowFallow }: { crops: any[]; value: string | null; onChange: (v: string | null) => void; allowFallow?: boolean }) {
  return (
    <TextField select size="small" value={value ?? '__fallow'} onChange={(e) => onChange(e.target.value === '__fallow' ? null : e.target.value)} sx={{ minWidth: 140 }}>
      {allowFallow && <MenuItem value="__fallow">Fallow</MenuItem>}
      {crops.map((c) => <MenuItem key={c.code} value={c.code}>{c.common_name}</MenuItem>)}
    </TextField>
  );
}

function SeqEditor({ crops, seq, onChange }: { crops: any[]; seq: Seq; onChange: (s: Seq) => void }) {
  return (
    <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', rowGap: 1, alignItems: 'center' }}>
      {seq.map((c, i) => <Box key={i} sx={{ display: 'flex', alignItems: 'center' }}>
        <CropSelect crops={crops} value={c} allowFallow onChange={(v) => onChange(seq.map((x, j) => (j === i ? v : x)))} />
        <IconButton size="small" aria-label="remove season" disabled={seq.length <= 1} onClick={() => onChange(seq.filter((_, j) => j !== i))}><CloseIcon fontSize="small" /></IconButton>
      </Box>)}
      <IconButton size="small" aria-label="add season" disabled={seq.length >= 40} onClick={() => onChange([...seq, crops[0] ? crops[0].code : null])}><AddIcon fontSize="small" /></IconButton>
    </Stack>
  );
}

const Findings = ({ r }: { r: any }) => <>
  {r.findings.map((f: any, i: number) => <Alert key={i} severity={f.severity} sx={{ py: 0, mt: 0.5 }}><b>{f.rule}</b>{f.seasons && f.seasons.length ? ` (season ${f.seasons.join(' → ')})` : ''}: {f.message}</Alert>)}
</>;

/** Several candidate sequences validated side by side, best first. */
export function RotationScenarios({ crops }: { crops: any[] }) {
  const [scenarios, setScenarios] = useState<{ name: string; crops: Seq }[]>([
    { name: 'A', crops: ['TOMATO', 'BEAN', 'CABBAGE', 'MAIZE'] }, { name: 'B', crops: ['MAIZE', 'MAIZE', 'BEAN', 'POTATO'] }]);
  const [spy, setSpy] = useState<any>({ v: 1 });
  const [out, setOut] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setError(null);
    try { setOut(await api('/rotation-plans/compare', { body: { scenarios, seasons_per_year: spy.v } })); } catch (e) { setError(errorText(e)); }
  };
  return (
    <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.5 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Alternative rotation scenarios</Typography>
      <Typography variant="body2" color="text.secondary">Each sequence repeats as a cycle. Scenarios are checked with the same rules as a single rotation and ranked.</Typography>
      {scenarios.map((sc, i) => <Box key={i} sx={{ display: 'grid', gridTemplateColumns: '90px 1fr auto', gap: 1, alignItems: 'center' }}>
        <TextField size="small" label="Name" value={sc.name} onChange={(e) => setScenarios(scenarios.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
        <SeqEditor crops={crops} seq={sc.crops} onChange={(c) => setScenarios(scenarios.map((x, j) => (j === i ? { ...x, crops: c } : x)))} />
        <IconButton aria-label="remove scenario" disabled={scenarios.length <= 2} onClick={() => setScenarios(scenarios.filter((_, j) => j !== i))}><DeleteIcon /></IconButton>
      </Box>)}
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Button size="small" startIcon={<AddIcon />} disabled={scenarios.length >= 6} onClick={() => setScenarios([...scenarios, { name: String.fromCharCode(65 + scenarios.length), crops: [...scenarios[0].crops] }])}>Add scenario</Button>
        <Box sx={{ width: 160 }}><NumField form={spy} set={setSpy} k="v" label="Seasons per year" /></Box>
        <Button variant="contained" onClick={run}>Compare scenarios</Button>
      </Stack>
      <ErrorNote error={error} />
      {out && <Grid container spacing={2}>
        {out.scenarios.map((r: any, i: number) => <Grid item xs={12} md={6} key={r.name}><Card variant="outlined" sx={{ borderColor: i === 0 ? 'success.main' : undefined }}><CardContent>
          <Typography variant="subtitle2">{i + 1}. {r.name} {i === 0 && <Chip size="small" color="success" label="best" />}</Typography>
          <Typography variant="body2">{r.names.join(' → ')} → (repeat)</Typography>
          <Alert severity={r.valid ? 'success' : 'error'} sx={{ py: 0, mt: 0.5 }}>{r.valid ? 'No hard conflicts' : 'Conflicts found'} · score {r.score}/100 · {r.families} families</Alert>
          <Findings r={r} />
        </CardContent></Card></Grid>)}
      </Grid>}
      {out && <Typography variant="caption" color="text.secondary">{out.note}</Typography>}
    </CardContent></Card>
  );
}

/** Saved multi-year plans: create, view, validate, approve/archive, delete. */
export function RotationPlans({ crops }: { crops: any[] }) {
  const { can } = useAuth();
  const [plans, setPlans] = useState<any[]>([]);
  const [farms, setFarms] = useState<any[]>([]);
  const [fields, setFields] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ start_year: new Date().getFullYear(), seasons_per_year: 1, name: '' });
  const [seq, setSeq] = useState<Seq>(['MAIZE', 'BEAN', 'POTATO', 'CABBAGE']);
  const [plan, setPlan] = useState<any>(null);
  const [check, setCheck] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api('/rotation-plans').then(setPlans).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); api('/farms?limit=200').then(setFarms).catch(() => undefined); }, []);
  useEffect(() => { setFields([]); if (form.farm_id) api(`/farms/${form.farm_id}/fields`).then(setFields).catch(() => undefined); }, [form.farm_id]);
  const open = async (id: number) => {
    setError(null); setCheck(null);
    try { setPlan(await api(`/rotation-plans/${id}`)); } catch (e) { setError(errorText(e)); }
  };
  const act = async (fn: () => Promise<any>) => { setError(null); try { await fn(); } catch (e) { setError(errorText(e)); } };
  const create = () => act(async () => {
    const byCode = new Map(crops.map((c) => [c.code, c.id]));
    const spy = Number(form.seasons_per_year) || 1;
    const r = await api('/rotation-plans', { body: { ...form, seasons: seq.map((c, i) => ({ season_name: `Year ${Math.floor(i / spy) + 1}${spy > 1 ? ` S${(i % spy) + 1}` : ''}`, crop_id: c ? byCode.get(c) : null })) } });
    setForm({ ...form, name: '' }); await load(); await open(r.id);
  });
  const validate = () => act(async () => { setCheck(await api(`/rotation-plans/${plan.id}/validate?save=1`, { body: {} })); await load(); await open(plan.id).then(() => undefined); });
  const status = (s: string) => act(async () => { await api(`/rotation-plans/${plan.id}/status`, { method: 'PUT', body: { status: s } }); await load(); await open(plan.id); });
  const del = () => window.confirm('Delete this plan?') && act(async () => { await api(`/rotation-plans/${plan.id}`, { method: 'DELETE' }); setPlan(null); await load(); });

  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={5}>
        {can('rotation.create') && <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>New multi-year plan</Typography>
          <TextField size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <TextField select size="small" label="Farm" value={form.farm_id || ''} onChange={(e) => setForm({ ...form, farm_id: Number(e.target.value), field_id: undefined })}>
            {farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
          <TextField select size="small" label="Field (optional)" value={form.field_id || ''} onChange={(e) => setForm({ ...form, field_id: Number(e.target.value) || undefined })}>
            <MenuItem value="">(none)</MenuItem>{fields.map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            <NumField form={form} set={setForm} k="start_year" label="Start year" />
            <NumField form={form} set={setForm} k="seasons_per_year" label="Seasons per year" />
          </Box>
          <Typography variant="caption">Seasons in order:</Typography>
          <SeqEditor crops={crops} seq={seq} onChange={setSeq} />
          <Button variant="contained" disabled={!form.name || !form.farm_id} onClick={create}>Save plan (draft)</Button>
        </CardContent></Card>}
        <Card variant="outlined">
          <DataTable rows={plans} onRowClick={(r) => open(r.id)} empty="No saved plans." cols={[
            { key: 'name', label: 'Plan', render: (r) => <b style={{ color: plan && plan.id === r.id ? '#2E7D32' : undefined }}>{r.name}</b> },
            { key: 'farm_name', label: 'Farm' }, { key: 'field_name', label: 'Field', render: (r) => r.field_name || '–' },
            { key: 'years', label: 'Years', render: (r) => `${r.start_year}–${r.start_year + r.cycle_years - 1}` }, { key: 'status', label: 'Status' }]} />
        </Card>
      </Grid>
      <Grid item xs={12} md={7}>
        <ErrorNote error={error} />
        {plan ? <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{plan.name} <Chip size="small" label={plan.status} /></Typography>
          <Typography variant="body2" color="text.secondary">{plan.start_year}–{plan.start_year + plan.cycle_years - 1} · {plan.seasons.length} season(s){plan.notes ? ` · ${plan.notes}` : ''}</Typography>
          <DataTable rows={plan.seasons.map((x: any) => ({ ...x, id: x.cycle_id }))} cols={[{ key: 'sequence_no', label: '#' },
            { key: 'year', label: 'Year', render: (x) => plan.start_year + x.year_no - 1 }, { key: 'season_name', label: 'Season' }, { key: 'crop_name', label: 'Crop', render: (x) => x.crop_name || 'Fallow' }]} />
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            <Button variant="outlined" onClick={validate}>Validate</Button>
            {can('rotation.approve') && plan.status === 'validated' && <Button variant="contained" color="success" onClick={() => status('approved')}>Approve</Button>}
            {can('rotation.edit') && plan.status !== 'archived' && <Button onClick={() => status('archived')}>Archive</Button>}
            {can('rotation.delete') && plan.status !== 'approved' && <Button color="error" onClick={del}>Delete</Button>}
          </Stack>
          {plan.status === 'draft' && <Typography variant="caption" color="text.secondary">Validate the plan before it can be approved. Approved plans cannot be changed; save a new plan instead.</Typography>}
          {check && <>
            <Alert severity={check.valid ? 'success' : 'error'}>{check.valid ? 'No hard conflicts' : 'Conflicts found'} · score {check.score}/100 · {check.families} families</Alert>
            <Findings r={check} />
          </>}
        </CardContent></Card> : <Alert severity="info">Select or create a plan.</Alert>}
      </Grid>
    </Grid>
  );
}

const SYSTEMS = ['row', 'strip', 'mixed', 'relay', 'companion', 'alley', 'temporal'];

/** Partner recommendations, the recorded relationship table, and a pair sent to AI review. */
export function IntercropTools({ crops }: { crops: any[] }) {
  const { can } = useAuth();
  const [main, setMain] = useState<string | null>('MAIZE');
  const [system, setSystem] = useState('row');
  const [recs, setRecs] = useState<any[] | null>(null);
  const [rels, setRels] = useState<any[]>([]);
  const [relFilter, setRelFilter] = useState('');
  const [pair, setPair] = useState<(string | null)[]>(['MAIZE', 'BEAN']);
  const [aiOut, setAiOut] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api(`/intercropping/relationships${relFilter ? `?relationship=${relFilter}` : ''}`).then(setRels).catch((e) => setError(errorText(e))); }, [relFilter]);
  const name = (code: string) => (crops.find((c) => c.code === code) || {}).common_name || code;
  const recommend = async () => {
    setError(null);
    try { setRecs(await api('/intercropping/recommend', { body: { crop: main, system_type: system, limit: 8 } })); } catch (e) { setError(errorText(e)); }
  };
  const ai = async () => {
    setError(null);
    try { setAiOut(await api('/ai/intercropping', { body: { crops: pair, system_type: system } })); } catch (e) { setError(errorText(e)); }
  };
  return (
    <Grid container spacing={2}>
      <Grid item xs={12}><ErrorNote error={error} /></Grid>
      <Grid item xs={12} md={6}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Best partners for a crop</Typography>
        <Stack direction="row" spacing={1}>
          <CropSelect crops={crops} value={main} onChange={setMain} />
          <TextField select size="small" label="System" value={system} onChange={(e) => setSystem(e.target.value)} sx={{ minWidth: 120 }}>
            {SYSTEMS.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
          <Button variant="contained" onClick={recommend} disabled={!main}>Find partners</Button>
        </Stack>
        {recs && <DataTable rows={recs.map((r, i) => ({ id: i, ...r }))} empty="No candidates." cols={[
          { key: 'crops', label: 'Partner', render: (r) => name(r.crops.find((c: string) => c !== main) || r.crops[1]) },
          { key: 'overall_score', label: 'Score', align: 'right' }, { key: 'rating', label: 'Rating' },
          { key: 'weak', label: 'Weakest factor', render: (r) => { const e: any = Object.entries(r.factors).sort((a: any, b: any) => a[1].score - b[1].score)[0]; return e ? `${e[0].replace(/_/g, ' ')} (${e[1].score})` : '–'; } }]} />}
        <Typography variant="caption" color="text.secondary">Scored with the 9-factor rules (light, root, water, nutrient competition, duration, canopy, timing, compatibility, pest relationship). Use “Evaluate” on the check tab for the full breakdown.</Typography>
      </CardContent></Card></Grid>
      <Grid item xs={12} md={6}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Send a pair to AI review</Typography>
        <Typography variant="body2" color="text.secondary">Stores the evaluation as a pending AI recommendation with its uncertainty, for an agronomist to approve or reject.</Typography>
        <Stack direction="row" spacing={1}>
          {pair.map((c, i) => <CropSelect key={i} crops={crops} value={c} onChange={(v) => setPair(pair.map((x, j) => (j === i ? v : x)))} />)}
          <Button variant="outlined" disabled={!can('ai.view') || !pair[0] || !pair[1] || pair[0] === pair[1]} onClick={ai}>Evaluate for review</Button>
        </Stack>
        {aiOut && <Box>
          <Typography variant="body2"><b>{aiOut.result.overall_score}</b>/100 ({aiOut.result.rating}) · confidence {Math.round((aiOut.confidence || 0) * 100)}% · <Chip size="small" color="warning" label={aiOut.approval_status} /></Typography>
          {aiOut.uncertainty && <Alert severity="info" sx={{ py: 0, mt: 0.5 }}>{aiOut.uncertainty}</Alert>}
          {(aiOut.explanation || []).map((e: string, i: number) => <Typography key={i} variant="caption" component="div" color="text.secondary">• {e}</Typography>)}
        </Box>}
      </CardContent></Card></Grid>
      <Grid item xs={12}><Card variant="outlined"><CardContent>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Recorded crop relationships</Typography>
          <TextField select size="small" value={relFilter} onChange={(e) => setRelFilter(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">all</MenuItem>{['beneficial', 'neutral', 'antagonistic'].map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}</TextField>
        </Stack>
        <DataTable rows={rels} empty="None recorded." cols={[{ key: 'pair', label: 'Pair', render: (r) => `${r.crop_a_name} + ${r.crop_b_name}` },
          { key: 'relationship', label: 'Relationship', render: (r) => <Chip size="small" label={r.relationship} color={r.relationship === 'beneficial' ? 'success' : r.relationship === 'antagonistic' ? 'error' : 'default'} /> },
          { key: 'score', label: 'Score', align: 'right' }, { key: 'reason', label: 'Reason' }, { key: 'source', label: 'Source' }]} />
        <Typography variant="caption" color="text.secondary">Edit relationships from a crop's detail panel on the Crop master data page.</Typography>
      </CardContent></Card></Grid>
    </Grid>
  );
}
