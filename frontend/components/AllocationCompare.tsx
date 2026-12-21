/** FR-009 allocation comparison and allocation history. */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, CardContent, Checkbox, Chip, IconButton, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText, fmt } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateCol, numCol, today } from './records';
import { DataTable, ErrorNote, NumField } from './ui';

const r2 = (v: any, dp = 2) => (v == null ? '–' : Number(v).toLocaleString(undefined, { maximumFractionDigits: dp }));

export function AllocationCompare({ allocations, crops }: { allocations: any[]; crops: any[] }) {
  const { units } = useAuth();
  const [picked, setPicked] = useState<number[]>([]);
  const [alts, setAlts] = useState<any[]>([]);
  const [alt, setAlt] = useState<any>({ planting_date: today() });
  const [varieties, setVarieties] = useState<any[]>([]);
  const [out, setOut] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setVarieties([]); if (alt.crop_id) api(`/crops/${alt.crop_id}/varieties`).then(setVarieties).catch(() => undefined); }, [alt.crop_id]);
  const toggle = (id: number) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const addAlt = () => {
    // default the field and area to the first picked allocation so "what if this plot grew X" is one click
    const base = allocations.find((a) => a.id === picked[0]);
    setAlts([...alts, { ...alt, field_id: alt.field_id || (base && base.field_id) || undefined, area_m2: alt.area_m2 || (base && Number(base.allocated_area_m2)) }]);
    setAlt({ planting_date: alt.planting_date });
  };
  const run = async () => {
    setError(null);
    try {
      setOut(await api('/crop-allocations/compare', { body: { allocation_ids: picked, alternatives: alts.map(({ crop_name, ...x }) => x) } }));
    } catch (e) { setError(errorText(e)); }
  };
  const n = picked.length + alts.length;
  const rows: [string, (i: any) => React.ReactNode][] = out ? [
    ['Source', (i) => (i.source === 'allocation' ? `allocation #${i.allocation_id} (${i.status})` : 'alternative (unsaved)')],
    ['Area', (i) => fmt.area(i.area_m2, units)],
    ['Spacing row × plant (m)', (i) => (i.row_spacing_m ? `${r2(i.row_spacing_m, 3)} × ${r2(i.plant_spacing_m, 3)}` : '–')],
    ['Plant population', (i) => r2(i.plant_population, 0)],
    ['Plants / m²', (i) => r2(i.density_per_m2)],
    ['Planting → harvest (est.)', (i) => `${i.planting_date || '–'} → ${i.expected_harvest_date || '–'}${i.growth_days ? ` (${i.growth_days} d)` : ''}`],
    ['Reference yield t/ha', (i) => r2(i.reference_yield_t_ha, 3)],
    ['Reference production t', (i) => r2(i.reference_production_t, 3)],
    ['AI predicted t/ha', (i) => (i.predicted ? `${r2(i.predicted.yield_t_ha, 3)} (${(i.predicted.interval_t_ha || []).join('–')}) · ${i.predicted.model}` : '–')],
    ['Measured t/ha', (i) => (i.measured ? <b>{r2(i.measured.yield_t_ha, 3)}</b> : '–')],
    ['Gross margin', (i) => (i.economics ? <span title={i.economics.basis}>{r2(i.economics.gross_margin)} <Typography component="span" variant="caption" color="text.secondary">({i.economics.basis})</Typography></span> : '–')],
    ['Warnings', (i) => (i.warnings.length ? i.warnings.map((w: string) => <Chip key={w} size="small" color="warning" label={w} sx={{ m: 0.25 }} />) : <Chip size="small" color="success" label="none" />)],
  ] : [];

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <ErrorNote error={error} />
      <Card variant="outlined"><CardContent>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>1. Pick existing allocations</Typography>
        <DataTable rows={allocations} empty="No allocations." cols={[
          { key: '_p', label: '', render: (r) => <Checkbox size="small" checked={picked.includes(r.id)} disabled={!picked.includes(r.id) && n >= 8} onChange={() => toggle(r.id)} /> },
          { key: 'crop_name', label: 'Crop', render: (r) => `${r.crop_name}${r.variety_name ? ' · ' + r.variety_name : ''}` },
          { key: 'field_name', label: 'Field / plot', render: (r) => [r.field_name, r.plot_code].filter(Boolean).join(' / ') || '–' },
          { key: 'allocated_area_m2', label: 'Area', align: 'right', render: (r) => fmt.area(r.allocated_area_m2, units) }, dateCol('planting_date', 'Planting'), { key: 'status', label: 'Status' }]} />
      </CardContent></Card>
      <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>2. Add alternatives (optional)</Typography>
        <Typography variant="body2" color="text.secondary">An alternative is not saved. Field and area default to the first picked allocation. Price and cost give an estimated gross margin.</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 1 }}>
          <TextField select size="small" label="Crop" value={alt.crop_id || ''} onChange={(e) => setAlt({ ...alt, crop_id: Number(e.target.value), variety_id: undefined })}>
            {crops.map((c) => <MenuItem key={c.id} value={c.id}>{c.common_name}</MenuItem>)}</TextField>
          <TextField select size="small" label="Variety" value={alt.variety_id || ''} onChange={(e) => setAlt({ ...alt, variety_id: Number(e.target.value) || undefined })} disabled={!varieties.length}>
            <MenuItem value="">(none)</MenuItem>{varieties.map((v) => <MenuItem key={v.id} value={v.id}>{v.name}</MenuItem>)}</TextField>
          <NumField form={alt} set={setAlt} k="area_m2" label="Area" unit="m²" />
          <TextField size="small" type="date" label="Planting date" InputLabelProps={{ shrink: true }} value={alt.planting_date || ''} onChange={(e) => setAlt({ ...alt, planting_date: e.target.value || undefined })} />
          <NumField form={alt} set={setAlt} k="price_per_t" label="Price" unit="per t" />
          <NumField form={alt} set={setAlt} k="cost_per_ha" label="Cost" unit="per ha" />
          <Button variant="outlined" disabled={!alt.crop_id || (!alt.area_m2 && !picked.length) || n >= 8} onClick={addAlt}>Add alternative</Button>
        </Box>
        {alts.map((a, i) => <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="body2">{(crops.find((c) => c.id === a.crop_id) || {}).common_name} · {r2(a.area_m2, 0)} m²{a.planting_date ? ` · ${a.planting_date}` : ''}{a.price_per_t != null ? ` · price ${a.price_per_t}/t` : ''}</Typography>
          <IconButton size="small" aria-label="remove alternative" onClick={() => setAlts(alts.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton></Box>)}
        <Box><Button variant="contained" disabled={n < 2} onClick={run}>Compare {n} option(s)</Button></Box>
      </CardContent></Card>
      {out && <Card variant="outlined"><CardContent sx={{ overflowX: 'auto' }}>
        <Box component="table" sx={{ borderCollapse: 'collapse', width: '100%', '& td, & th': { borderBottom: '1px solid #eee', p: 0.75, textAlign: 'left', verticalAlign: 'top', fontSize: 14 } }}>
          <thead><tr><th />{out.items.map((i: any, k: number) => <th key={k}>{i.label}</th>)}</tr></thead>
          <tbody>{rows.map(([label, f]) => <tr key={label}><td><b>{label}</b></td>{out.items.map((i: any, k: number) => <td key={k}>{f(i)}</td>)}</tr>)}</tbody>
        </Box>
        {out.notes.map((t: string) => <Typography key={t} variant="caption" color="text.secondary" component="div">{t}</Typography>)}
      </CardContent></Card>}
    </Box>
  );
}

export function AllocationHistory({ farms }: { farms: any[] }) {
  const [farmId, setFarmId] = useState<number | ''>('');
  const [fields, setFields] = useState<any[]>([]);
  const [plots, setPlots] = useState<any[]>([]);
  const [fieldId, setFieldId] = useState<number | ''>('');
  const [plotId, setPlotId] = useState<number | ''>('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setFields([]); setFieldId(''); if (farmId) api(`/farms/${farmId}/fields`).then(setFields).catch(() => undefined); }, [farmId]);
  useEffect(() => { setPlots([]); setPlotId(''); if (fieldId) api(`/plots?field_id=${fieldId}&limit=500`).then(setPlots).catch(() => undefined); }, [fieldId]);
  useEffect(() => {
    setData(null); setError(null);
    if (!fieldId) return;
    api(`/crop-allocations/history?${plotId ? `plot_id=${plotId}` : `field_id=${fieldId}`}`).then(setData).catch((e) => setError(errorText(e)));
  }, [fieldId, plotId]);
  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <TextField select size="small" label="Farm" value={farmId} onChange={(e) => setFarmId(Number(e.target.value) || '')} sx={{ minWidth: 200 }}>
          {farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
        <TextField select size="small" label="Field" value={fieldId} onChange={(e) => setFieldId(Number(e.target.value) || '')} sx={{ minWidth: 200 }} disabled={!fields.length}>
          {fields.map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField>
        <TextField select size="small" label="Plot (optional)" value={plotId} onChange={(e) => setPlotId(Number(e.target.value) || '')} sx={{ minWidth: 160 }} disabled={!plots.length}>
          <MenuItem value="">(whole field)</MenuItem>{plots.map((p) => <MenuItem key={p.id} value={p.id}>{p.code}</MenuItem>)}</TextField>
      </Box>
      <ErrorNote error={error} />
      {data && <Card variant="outlined"><CardContent>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>History of {data.target.type} {data.target.code}</Typography>
        {data.allocations.length === 0 ? <Alert severity="info">No allocations recorded here.</Alert> :
          <DataTable rows={data.allocations} cols={[
            { key: 'crop_name', label: 'Crop', render: (r) => <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: r.color_hex || '#8BC34A' }} />{r.crop_name}{r.variety_name ? ` · ${r.variety_name}` : ''}</Box> },
            { key: 'family', label: 'Family' }, { key: 'plot_code', label: 'Plot', render: (r) => r.plot_code || '–' },
            dateCol('planting_date', 'Planted'), dateCol('expected_harvest_date', 'Harvest (est.)'), numCol('allocated_area_m2', 'Area m²', 0),
            { key: 'status', label: 'Status' }, numCol('measured_t_ha', 'Measured t/ha', 2),
            { key: 'events', label: 'Status changes', render: (r) => r.events.map((e: any, i: number) => <Typography key={i} variant="caption" component="div">
              {String(e.at).slice(0, 16)} · {e.action.replace('status_', '→ ')}{e.by ? ` · ${e.by}` : ''}</Typography>) }]} />}
        <Typography variant="caption" color="text.secondary">Oldest first, including cancelled allocations. Status changes come from the audit log.</Typography>
      </CardContent></Card>}
    </Box>
  );
}
