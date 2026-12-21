import { Alert, Button, Card, CardContent, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { ErrorNote, KeyValues, NumField, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

export default function Calculators() {
  const { units } = useAuth();
  const L = units === 'imperial' ? 'ft' : 'm';
  const [crops, setCrops] = useState<any[]>([]);
  const [sp, setSp] = useState<any>({ field_length: 100, field_width: 50, headland: 3, border: 1, arrangement: 'rectangular', germination_pct: 90, field_establishment_pct: 95 });
  const [spOut, setSpOut] = useState<any>(null);
  const [ir, setIr] = useState<any>({ area_m2: 10000, method: 'drip', period_days: 30, kc: 1.05, et0_mm_day: 5, rainfall_mm: 40 });
  const [irOut, setIrOut] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api('/crops?limit=500').then(setCrops).catch(() => undefined); }, []);

  const runSpacing = async () => {
    setError(null);
    try { setSpOut(await api('/crop-allocations/calculate', { body: { ...sp, units } })); } catch (e) { setError(errorText(e)); }
  };
  const runIrr = async () => {
    setError(null);
    try { setIrOut(await api('/irrigation/calculate', { body: ir })); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="Agricultural calculators" subtitle="Plant population (FR-010) and irrigation requirement (FR-020). Formulas are shown with every result." />
      <ErrorNote error={error} />
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Plant spacing &amp; population</Typography>
            <TextField select size="small" label="Crop (fills spacing from master data)" value={sp.crop_id || ''}
              onChange={(e) => setSp({ ...sp, crop_id: e.target.value || undefined, row_spacing: undefined, plant_spacing: undefined })}>
              <MenuItem value="">(enter spacing manually)</MenuItem>
              {crops.map((c) => <MenuItem key={c.id} value={c.id}>{c.common_name}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={1}><NumField form={sp} set={setSp} k="field_length" label="Field length" unit={L} /><NumField form={sp} set={setSp} k="field_width" label="Field width" unit={L} /></Stack>
            <Stack direction="row" spacing={1}><NumField form={sp} set={setSp} k="row_spacing" label="Row spacing" unit={L} /><NumField form={sp} set={setSp} k="plant_spacing" label="Plant spacing" unit={L} /></Stack>
            <TextField select size="small" label="Arrangement" value={sp.arrangement} onChange={(e) => setSp({ ...sp, arrangement: e.target.value })}>
              {['rectangular', 'square', 'triangular'].map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={1}><NumField form={sp} set={setSp} k="headland" label="Headland each end" unit={L} /><NumField form={sp} set={setSp} k="border" label="Border each side" unit={L} /></Stack>
            <Stack direction="row" spacing={1}><NumField form={sp} set={setSp} k="bed_width" label="Bed width" unit={L} /><NumField form={sp} set={setSp} k="path_width" label="Path width" unit={L} /></Stack>
            <Stack direction="row" spacing={1}><NumField form={sp} set={setSp} k="seeds_per_hill" label="Seeds / hill" /><NumField form={sp} set={setSp} k="germination_pct" label="Germination" unit="%" /><NumField form={sp} set={setSp} k="field_establishment_pct" label="Establishment" unit="%" /></Stack>
            <NumField form={sp} set={setSp} k="seed_weight_g_per_1000" label="1000-seed weight" unit="g" />
            <Button variant="contained" onClick={runSpacing}>Calculate</Button>
            {spOut && <>
              <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>{spOut.formula}</Typography>
              <KeyValues data={{
                gross_area: `${spOut.gross_area.m2} m² (${spOut.gross_area.ha} ha / ${spOut.gross_area.acre} ac)`,
                usable_area: `${spOut.usable_area.m2} m² (${spOut.usable_area.ha} ha)`, border_allowance_m2: spOut.border_allowance_m2,
                bed_utilization_pct: spOut.bed_utilization_pct, density_per_m2: spOut.density_plants_per_m2, density_per_ha: spOut.density_plants_per_ha,
                population_theoretical: spOut.population_theoretical, population_plantable: spOut.population_discrete, rows: spOut.rows, plants_per_row: spOut.plants_per_row,
                seeds_required: spOut.seeds_required, seed_kg: spOut.seed_kg,
              }} />
              {spOut.warnings.map((w: string, i: number) => <Alert key={i} severity="warning" sx={{ py: 0 }}>{w}</Alert>)}
            </>}
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Irrigation requirement (FAO-56)</Typography>
            <Stack direction="row" spacing={1}><NumField form={ir} set={setIr} k="area_m2" label="Area" unit="m²" /><NumField form={ir} set={setIr} k="period_days" label="Period" unit="days" /></Stack>
            <Stack direction="row" spacing={1}>
              <TextField select size="small" label="Method" value={ir.method} onChange={(e) => setIr({ ...ir, method: e.target.value })} sx={{ minWidth: 150 }}>
                {['drip', 'subsurface', 'micro_sprinkler', 'sprinkler', 'pivot', 'furrow', 'flood'].map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
              </TextField>
              <NumField form={ir} set={setIr} k="efficiency_pct" label="Efficiency override" unit="%" />
            </Stack>
            <Stack direction="row" spacing={1}><NumField form={ir} set={setIr} k="kc" label="Crop coefficient Kc" /><NumField form={ir} set={setIr} k="rainfall_mm" label="Rain in period" unit="mm" /></Stack>
            <NumField form={ir} set={setIr} k="et0_mm_day" label="Reference ET0 (leave empty to use Hargreaves)" unit="mm/day" />
            {ir.et0_mm_day == null && <Stack direction="row" spacing={1}>
              <NumField form={ir} set={setIr} k="tmin_c" label="Tmin" unit="°C" /><NumField form={ir} set={setIr} k="tmax_c" label="Tmax" unit="°C" />
              <NumField form={ir} set={setIr} k="latitude" label="Latitude" /><NumField form={ir} set={setIr} k="day_of_year" label="Day of year" />
            </Stack>}
            <Typography variant="caption" color="text.secondary">Optional drip system check</Typography>
            <Stack direction="row" spacing={1}><NumField form={ir} set={setIr} k="emitter_flow_l_h" label="Emitter flow" unit="L/h" /><NumField form={ir} set={setIr} k="emitter_spacing_m" label="Emitter spacing" unit="m" /><NumField form={ir} set={setIr} k="lateral_spacing_m" label="Lateral spacing" unit="m" /></Stack>
            <NumField form={ir} set={setIr} k="available_water_m3" label="Available water" unit="m³" />
            <Button variant="contained" onClick={runIrr}>Calculate</Button>
            {irOut && <>
              <KeyValues data={{ ...irOut, warnings: undefined }} />
              {irOut.warnings.map((w: string, i: number) => <Alert key={i} severity="warning" sx={{ py: 0 }}>{w}</Alert>)}
              <Alert severity="info" sx={{ py: 0 }}>Advisory only: CLIS never operates irrigation equipment.</Alert>
            </>}
          </CardContent></Card>
        </Grid>
      </Grid>
    </>
  );
}
