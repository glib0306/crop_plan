import { Alert, Box, Button, Card, CardContent, Checkbox, Chip, FormControlLabel, Grid, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { AllocationOptimiser, Envelope, FieldPicker, PredictionHistory, ReviewQueue } from '../components/AiPanels';
import ModelVersions from '../components/ModelVersions';
import { allocLabel } from '../components/records';
import { DataTable, ErrorNote, KeyValues, NumField, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';

const TABS = ['Crop suitability', 'Yield prediction', 'Irrigation', 'Rotation', 'Allocation optimiser', 'Review queue', 'History', 'Models'];

export default function AI() {
  const [tab, setTab] = useState(0);
  const [crops, setCrops] = useState<any[]>([]);
  const [allocations, setAllocations] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  // suitability
  const [site, setSite] = useState<any>({ ph: 6.4, temp_mean_c: 22, temp_min_c: 8, rainfall_mm: 750, frost_risk: false, irrigation_available: false });
  const [suitField, setSuitField] = useState<number | null>(null);
  const [override, setOverride] = useState(true);
  const [suit, setSuit] = useState<any>(null);
  // yield
  const [yMode, setYMode] = useState<'allocation' | 'manual'>('manual');
  const [yf, setYf] = useState<any>({ crop: 'MAIZE', area_m2: 10000, plant_population: 50000, fertiliser_level: 'recommended', irrigated: '' });
  const [yField, setYField] = useState<number | null>(null);
  const [varieties, setVarieties] = useState<any[]>([]);
  const [yOut, setYOut] = useState<any>(null);
  // irrigation
  const [irf, setIrf] = useState<any>({ crop: 'TOMATO', area_m2: 2000, days_after_planting: 50, method: 'drip', horizon_days: 7, texture: 'loam' });
  const [irField, setIrField] = useState<number | null>(null);
  const [irOut, setIrOut] = useState<any>(null);
  // rotation
  const [rotf, setRotf] = useState<any>({ seasons: 4, previous: '' });
  const [rotField, setRotField] = useState<number | null>(null);
  const [rotOut, setRotOut] = useState<any>(null);
  // models
  const [models, setModels] = useState<any>(null);
  const [model, setModel] = useState<string | null>(null);

  useEffect(() => {
    api('/crops?limit=500').then(setCrops).catch((e) => setError(errorText(e)));
    api('/crop-allocations').then(setAllocations).catch(() => undefined);
  }, []);
  useEffect(() => { if (tab === 7) api('/ai/models').then(setModels).catch((e) => setError(errorText(e))); }, [tab]);
  const cropId = (code: string) => (crops.find((c) => c.code === code) || {}).id;
  useEffect(() => {
    setVarieties([]);
    const id = cropId(yf.crop);
    if (id) api(`/crops/${id}/varieties`).then(setVarieties).catch(() => undefined);
  }, [yf.crop, crops]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<any>, set: (x: any) => void) => {
    setError(null);
    try { set(await fn()); } catch (e) { setError(errorText(e)); }
  };
  const cropPick = (v: string, on: (c: string) => void) => (
    <TextField select size="small" label="Crop" value={v} onChange={(e) => on(e.target.value)}>{crops.map((c) => <MenuItem key={c.code} value={c.code}>{c.common_name}</MenuItem>)}</TextField>
  );

  const suitBody = () => ({ field_id: suitField || undefined, site: !suitField || override ? site : undefined });
  const yieldBody = () => {
    const m = { fertiliser_level: yf.fertiliser_level || undefined, irrigated: yf.irrigated === '' ? undefined : yf.irrigated === 'yes' };
    if (yMode === 'allocation') return { allocation_id: yf.allocation_id, ...m };
    return { crop: yf.crop, area_m2: yf.area_m2, plant_population: yf.plant_population, planting_date: yf.planting_date || undefined, variety_id: yf.variety_id || undefined,
      field_id: yField || undefined, site: yField ? undefined : site, ...m };
  };

  return (
    <>
      <PageHeader title="AI intelligence" subtitle="Runs on the local CPU AI service. Every result is stored as a pending recommendation for professional review and never changes approved plans." />
      <ErrorNote error={error} />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable">
        {TABS.map((t) => <Tab key={t} label={t} />)}
      </Tabs>

      {tab === 0 && <Grid container spacing={2}>
        <Grid item xs={12} md={4}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          <Typography variant="subtitle2">Site</Typography>
          <FieldPicker value={suitField} onChange={(id) => { setSuitField(id); setOverride(!id); }} />
          {suitField && <FormControlLabel control={<Checkbox checked={override} onChange={(e) => setOverride(e.target.checked)} />} label="Override the field's records with the values below" />}
          {(!suitField || override) && <>
            <NumField form={site} set={setSite} k="ph" label="Soil pH" />
            <NumField form={site} set={setSite} k="temp_mean_c" label="Mean growing-season temperature" unit="°C" />
            <NumField form={site} set={setSite} k="temp_min_c" label="Absolute minimum temperature" unit="°C" />
            <NumField form={site} set={setSite} k="rainfall_mm" label="Annual rainfall" unit="mm" />
            <NumField form={site} set={setSite} k="ec_ds_m" label="Soil EC" unit="dS/m" />
            <TextField select size="small" label="Frost risk" value={String(site.frost_risk)} onChange={(e) => setSite({ ...site, frost_risk: e.target.value === 'true' })}>
              <MenuItem value="false">no</MenuItem><MenuItem value="true">yes</MenuItem></TextField>
            <TextField select size="small" label="Irrigation available" value={String(site.irrigation_available)} onChange={(e) => setSite({ ...site, irrigation_available: e.target.value === 'true' })}>
              <MenuItem value="false">no</MenuItem><MenuItem value="true">yes</MenuItem></TextField>
          </>}
          <Button variant="contained" onClick={() => run(() => api('/ai/crop-suitability', { body: suitBody() }), setSuit)}>Rank crops</Button>
        </CardContent></Card></Grid>
        <Grid item xs={12} md={8}>{suit && <Card variant="outlined"><CardContent>
          <DataTable rows={suit.result.ranking} cols={[{ key: 'crop_name', label: 'Crop' },
            { key: 'class', label: 'Class', render: (r) => <Chip size="small" label={r.class} color={r.class === 'S1' ? 'success' : r.class === 'N' ? 'error' : r.class === 'S2' ? 'primary' : 'warning'} /> },
            { key: 'score', label: 'Score', align: 'right' },
            ...(suit.result.deployed_model ? [{ key: 'model_probability', label: `P(suitable) ${suit.result.deployed_model.code}`, align: 'right' as const, render: (r: any) => (r.model_probability == null ? '–' : r.model_probability) }] : []),
            { key: 'limiting_factor', label: 'Limiting', render: (r) => r.limiting_factor || '–' }, { key: 'explanation', label: 'Why', render: (r) => r.explanation.join('; ') }]} />
          {suit.site_used && <Box sx={{ mt: 1 }}><Typography variant="subtitle2">Site values used{suit.input_refs && suit.input_refs.soil_sample_id ? ` (soil sample #${suit.input_refs.soil_sample_id}${suit.input_refs.climate_station_id ? `, climate station #${suit.input_refs.climate_station_id}` : ''})` : ''}</Typography>
            <KeyValues data={{ ...suit.site_used, historical_yields: suit.site_used.historical_yields ? `${suit.site_used.historical_yields.length} record(s)` : undefined }} /></Box>}
          <Envelope r={suit} />
        </CardContent></Card>}</Grid>
      </Grid>}

      {tab === 1 && <Grid container spacing={2}>
        <Grid item xs={12} md={4}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          <TextField select size="small" label="Predict for" value={yMode} onChange={(e) => setYMode(e.target.value as any)}>
            <MenuItem value="allocation">an existing allocation</MenuItem><MenuItem value="manual">a crop and area I enter</MenuItem></TextField>
          {yMode === 'allocation' ? <>
            <TextField select size="small" label="Allocation" value={yf.allocation_id || ''} onChange={(e) => setYf({ ...yf, allocation_id: Number(e.target.value) })}>
              {allocations.filter((a) => a.status !== 'cancelled').map((a) => <MenuItem key={a.id} value={a.id}>{allocLabel(a)}</MenuItem>)}</TextField>
            <Typography variant="caption" color="text.secondary">Crop, variety, area, population, planting date and field come from the allocation; the prediction is linked to it for later accuracy monitoring.</Typography>
          </> : <>
            {cropPick(yf.crop, (c) => setYf({ ...yf, crop: c, variety_id: undefined }))}
            <TextField select size="small" label="Variety" value={yf.variety_id || ''} disabled={!varieties.length} onChange={(e) => setYf({ ...yf, variety_id: Number(e.target.value) || undefined })}
              helperText={varieties.length ? 'its potential yield replaces the crop default' : 'no varieties recorded'}>
              <MenuItem value="">(best recorded)</MenuItem>{varieties.map((v) => <MenuItem key={v.id} value={v.id}>{v.name}{v.potential_yield_t_ha != null ? ` · ${Number(v.potential_yield_t_ha)} t/ha` : ''}</MenuItem>)}</TextField>
            <NumField form={yf} set={setYf} k="area_m2" label="Area" unit="m²" />
            <NumField form={yf} set={setYf} k="plant_population" label="Plant population" />
            <TextField size="small" type="date" label="Planting date" InputLabelProps={{ shrink: true }} value={yf.planting_date || ''} onChange={(e) => setYf({ ...yf, planting_date: e.target.value || undefined })} />
            <FieldPicker value={yField} onChange={(id) => setYField(id)} />
            {!yField && <Typography variant="caption" color="text.secondary">Without a field, the site values from the suitability tab are used.</Typography>}
          </>}
          <Typography variant="subtitle2">Management</Typography>
          <TextField select size="small" label="Water supply" value={yf.irrigated} onChange={(e) => setYf({ ...yf, irrigated: e.target.value })}>
            <MenuItem value="">(not stated)</MenuItem><MenuItem value="yes">irrigated</MenuItem><MenuItem value="no">rain-fed</MenuItem></TextField>
          <TextField select size="small" label="Fertiliser level" value={yf.fertiliser_level || ''} onChange={(e) => setYf({ ...yf, fertiliser_level: e.target.value || undefined })}>
            <MenuItem value="">(not stated)</MenuItem>{['none', 'low', 'medium', 'recommended', 'high'].map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}</TextField>
          <Button variant="contained" disabled={yMode === 'allocation' && !yf.allocation_id} onClick={() => run(() => api('/ai/yield-prediction', { body: yieldBody() }), setYOut)}>Predict</Button>
        </CardContent></Card></Grid>
        <Grid item xs={12} md={8}>{yOut && <Card variant="outlined"><CardContent>
          <Typography variant="h5">{yOut.result.yield_t_ha} t/ha <Typography component="span" color="text.secondary">({yOut.result.interval_t_ha[0]}–{yOut.result.interval_t_ha[1]})</Typography></Typography>
          <Typography>Total {yOut.result.total_t} t · <b>predicted</b>, not measured</Typography>
          {yOut.result.rule_estimate_t_ha != null && <Typography variant="body2" color="text.secondary">Rule estimate for comparison: {yOut.result.rule_estimate_t_ha} t/ha</Typography>}
          <Alert severity="info" sx={{ mt: 1, py: 0 }}>{yOut.note}</Alert>
          <Envelope r={yOut} />
        </CardContent></Card>}</Grid>
      </Grid>}

      {tab === 2 && <Grid container spacing={2}>
        <Grid item xs={12} md={4}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          {cropPick(irf.crop, (c) => setIrf({ ...irf, crop: c }))}
          <FieldPicker value={irField} onChange={(id) => setIrField(id)} />
          <NumField form={irf} set={setIrf} k="area_m2" label="Area" unit="m²" />
          <NumField form={irf} set={setIrf} k="days_after_planting" label="Days after planting" />
          <NumField form={irf} set={setIrf} k="et0" label="ET0 (blank = farm climate records)" unit="mm/day" />
          <TextField select size="small" label="Soil texture" value={irf.texture} onChange={(e) => setIrf({ ...irf, texture: e.target.value })}>
            {['sand', 'loamy sand', 'sandy loam', 'loam', 'silt loam', 'clay loam', 'clay'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}</TextField>
          <TextField select size="small" label="Method" value={irf.method} onChange={(e) => setIrf({ ...irf, method: e.target.value })}>
            {['drip', 'sprinkler', 'micro_sprinkler', 'furrow', 'pivot'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}</TextField>
          <NumField form={irf} set={setIrf} k="available_water_m3" label="Available water" unit="m³" />
          <Button variant="contained" onClick={() => run(() => api('/ai/irrigation', { body: { crop: irf.crop, area_m2: irf.area_m2, days_after_planting: irf.days_after_planting, method: irf.method,
            horizon_days: irf.horizon_days, available_water_m3: irf.available_water_m3, field_id: irField || undefined,
            weather: irf.et0 != null && irf.et0 !== '' ? { et0_mm_day: irf.et0 } : {}, soil: { texture: irf.texture } } }), setIrOut)}>Recommend</Button>
        </CardContent></Card></Grid>
        <Grid item xs={12} md={8}>{irOut && <Card variant="outlined"><CardContent>
          <Typography>Stage <b>{irOut.result.growth_stage}</b> (Kc {irOut.result.kc}) · ET0 {irOut.result.et0_mm_day} mm/day · ETc {irOut.result.etc_mm_day} mm/day</Typography>
          <Typography variant="body2" color="text.secondary">ET0 source: {irOut.et0_source}</Typography>
          <Typography>Irrigate about every <b>{irOut.result.suggested_interval_days} days</b> with {irOut.result.gross_depth_per_event_mm} mm gross ({irOut.result.net_depth_per_event_mm} mm net).</Typography>
          <Typography>Next {irOut.result.horizon_days} days: {irOut.result.horizon_volume_m3} m³</Typography>
          {irOut.result.warnings.map((w: string) => <Alert key={w} severity="warning" sx={{ mt: 1 }}>{w}</Alert>)}
          <Alert severity="info" sx={{ mt: 1 }}>{irOut.safety}</Alert>
          <Envelope r={irOut} />
        </CardContent></Card>}</Grid>
      </Grid>}

      {tab === 3 && <Grid container spacing={2}>
        <Grid item xs={12} md={4}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          <NumField form={rotf} set={setRotf} k="seasons" label="Seasons in the cycle" min={2} />
          <FieldPicker value={rotField} onChange={(id) => setRotField(id)} label="Field (previous crops from its history)" />
          <TextField size="small" label="Previous crops (codes, oldest first)" placeholder="MAIZE, POTATO" value={rotf.previous} onChange={(e) => setRotf({ ...rotf, previous: e.target.value })}
            helperText={rotField ? 'leave empty to use the field\'s allocations' : undefined} />
          <Button variant="contained" onClick={() => run(() => api('/ai/rotation', { body: { seasons: rotf.seasons, field_id: rotField || undefined,
            previous_crops: rotf.previous.split(',').map((s: string) => s.trim().toUpperCase()).filter(Boolean),
            candidates: crops.filter((c) => !c.is_perennial).map((c) => c.code) } }), setRotOut)}>Recommend rotations</Button>
        </CardContent></Card></Grid>
        <Grid item xs={12} md={8}>{rotOut && <Card variant="outlined"><CardContent>
          {rotOut.input_refs && rotOut.input_refs.previous && rotOut.input_refs.previous.length > 0 && <Typography variant="body2" sx={{ mb: 1 }}>Previous crops: {rotOut.input_refs.previous.join(' → ')}</Typography>}
          <DataTable rows={rotOut.result.alternatives.map((a: any, i: number) => ({ id: i, ...a }))} cols={[{ key: 'names', label: 'Sequence', render: (r) => r.names.join(' → ') },
            { key: 'score', label: 'Score', align: 'right' }, { key: 'issues', label: 'Issues', render: (r) => (r.issues.length ? r.issues.join('; ') : 'none') }]} />
          <Envelope r={rotOut} />
        </CardContent></Card>}</Grid>
      </Grid>}

      {tab === 4 && <AllocationOptimiser crops={crops} />}
      {tab === 5 && <ReviewQueue />}
      {tab === 6 && <PredictionHistory />}

      {tab === 7 && models && <Card variant="outlined"><CardContent>
        <Alert severity={models.service.status === 'ok' ? 'success' : 'error'} sx={{ mb: 2 }}>
          AI service: {models.service.status}{models.service.python ? ` · Python ${models.service.python} · scikit-learn ${models.service.sklearn ? 'available' : 'not installed (training disabled)'}` : ` · ${models.service.error}`}
        </Alert>
        <DataTable rows={models.models} onRowClick={(r) => setModel(r.code)} cols={[{ key: 'code', label: 'Code', render: (r) => <b style={{ color: model === r.code ? '#2E7D32' : undefined }}>{r.code}</b> },
          { key: 'name', label: 'Name' }, { key: 'task', label: 'Task' }, { key: 'algorithm', label: 'Algorithm' },
          { key: 'deployed_version', label: 'Deployed version', render: (r) => r.deployed_version || 'rules (no trained version)' }]} />
        <Typography variant="caption" color="text.secondary">Click a model to see its versions, evaluation metrics, deployment history and performance on real outcomes. A deployed trained version is used for its task (checksum-verified); otherwise the rule model runs.</Typography>
        {model && <ModelVersions code={model} onChanged={() => api('/ai/models').then(setModels).catch(() => undefined)} />}
      </CardContent></Card>}
    </>
  );
}
