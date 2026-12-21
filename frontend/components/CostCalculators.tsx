/** FR-024 calculated costs: seed and pump energy, savable as expenses. Entered expenses stay as they are. */
import { Alert, Box, Button, Card, CardContent, Grid, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { today } from './records';
import { KeyValues, NumField } from './ui';

function SaveExpense({ category, amount, note, farmOpts, allocOpts }: { category: string; amount: number; note: string; farmOpts: any[]; allocOpts: any[] }) {
  const { can } = useAuth();
  const [f, setF] = useState<any>({ currency: 'USD', incurred_on: today() });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!can('economics.create')) return null;
  const save = async () => {
    setErr(null); setMsg(null);
    try {
      await api('/economics/expenses', { body: { farm_id: f.farm_id, allocation_id: f.allocation_id, category, incurred_on: f.incurred_on, amount, currency: f.currency, notes: note.slice(0, 500) } });
      setMsg(`Saved as a ${category} expense of ${amount} ${f.currency}.`);
    } catch (e) { setErr(errorText(e)); }
  };
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1, mt: 1 }}>
      <TextField select size="small" label="Farm" value={f.farm_id || ''} onChange={(e) => setF({ ...f, farm_id: Number(e.target.value) || undefined })}>
        {farmOpts.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}</TextField>
      <TextField select size="small" label="Allocation" value={f.allocation_id || ''} onChange={(e) => setF({ ...f, allocation_id: Number(e.target.value) || undefined })}>
        <MenuItem value="">(farm overhead)</MenuItem>{allocOpts.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}</TextField>
      <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.incurred_on} onChange={(e) => setF({ ...f, incurred_on: e.target.value })} />
      <TextField size="small" label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase().slice(0, 3) })} />
      <Button variant="outlined" disabled={!f.farm_id} onClick={save}>Save as expense</Button>
      {msg && <Alert severity="success" sx={{ gridColumn: '1 / -1', py: 0 }}>{msg}</Alert>}
      {err && <Alert severity="error" sx={{ gridColumn: '1 / -1', py: 0 }}>{err}</Alert>}
    </Box>
  );
}

export default function CostCalculators({ farmOpts, allocOpts }: { farmOpts: any[]; allocOpts: any[] }) {
  const [seed, setSeed] = useState<any>({ area_ha: 1, price_per_kg: 4, plants_per_ha: 66667, seeds_per_hill: 1, germination_pct: 90, emergence_pct: 95, thousand_seed_weight_g: 300, waste_pct: 5 });
  const [byRate, setByRate] = useState(false);
  const [seedOut, setSeedOut] = useState<any>(null);
  const [en, setEn] = useState<any>({ hours_per_irrigation: 3, irrigations: 20, tariff_per_kwh: 0.12, efficiency_pct: 60 });
  const [pumps, setPumps] = useState<any[]>([]);
  const [enOut, setEnOut] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api('/irrigation/pumps?limit=500').then(setPumps).catch(() => undefined); }, []);

  const runSeed = async () => {
    setError(null);
    const body = { ...seed };
    if (byRate) { delete body.plants_per_ha; delete body.seeds_per_hill; delete body.germination_pct; delete body.emergence_pct; delete body.thousand_seed_weight_g; }
    else delete body.seed_rate_kg_ha;
    try { setSeedOut(await api('/economics/calc/seed-cost', { body })); } catch (e) { setError(errorText(e)); }
  };
  const runEnergy = async () => {
    setError(null);
    try { setEnOut(await api('/economics/calc/energy-cost', { body: en })); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Seed cost</Typography>
          <TextField select size="small" label="Seed quantity from" value={byRate ? 'rate' : 'pop'} onChange={(e) => setByRate(e.target.value === 'rate')}>
            <MenuItem value="pop">plant population and seed weight</MenuItem><MenuItem value="rate">seed rate (kg/ha)</MenuItem></TextField>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            <NumField form={seed} set={setSeed} k="area_ha" label="Area" unit="ha" />
            <NumField form={seed} set={setSeed} k="price_per_kg" label="Seed price" unit="per kg" />
            {byRate ? <NumField form={seed} set={setSeed} k="seed_rate_kg_ha" label="Seed rate" unit="kg/ha" /> : <>
              <NumField form={seed} set={setSeed} k="plants_per_ha" label="Plants" unit="/ha" />
              <NumField form={seed} set={setSeed} k="seeds_per_hill" label="Seeds per hill" />
              <NumField form={seed} set={setSeed} k="germination_pct" label="Germination" unit="%" />
              <NumField form={seed} set={setSeed} k="emergence_pct" label="Field emergence" unit="%" />
              <NumField form={seed} set={setSeed} k="thousand_seed_weight_g" label="1000-seed weight" unit="g" />
            </>}
            <NumField form={seed} set={setSeed} k="waste_pct" label="Waste allowance" unit="%" />
          </Box>
          <Typography variant="caption" color="text.secondary">Plant population comes from the spacing calculator (Calculators page).</Typography>
          <Button variant="contained" onClick={runSeed}>Calculate</Button>
          {seedOut && <><KeyValues data={{ ...seedOut, method: undefined }} /><Typography variant="caption" color="text.secondary">{seedOut.method}</Typography>
            <SaveExpense category="seed" amount={seedOut.cost} note={`calculated: ${seedOut.total_seed_kg} kg seed (${seedOut.seed_kg_per_ha} kg/ha × ${seed.area_ha} ha) at ${seed.price_per_kg}/kg`} farmOpts={farmOpts} allocOpts={allocOpts} /></>}
        </CardContent></Card></Grid>
        <Grid item xs={12} md={6}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Irrigation pumping energy cost</Typography>
          <TextField select size="small" label="Pump record (optional)" value={en.pump_id || ''} onChange={(e) => setEn({ ...en, pump_id: Number(e.target.value) || undefined })}>
            <MenuItem value="">(enter values)</MenuItem>{pumps.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}{p.power_kw != null ? ` · ${Number(p.power_kw)} kW` : ''}</MenuItem>)}</TextField>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            <NumField form={en} set={setEn} k="power_kw" label="Input power" unit="kW" />
            <NumField form={en} set={setEn} k="flow_m3_h" label="or flow" unit="m³/h" />
            <NumField form={en} set={setEn} k="head_m" label="and head" unit="m" />
            <NumField form={en} set={setEn} k="efficiency_pct" label="Pump + motor efficiency" unit="%" />
            <NumField form={en} set={setEn} k="hours_per_irrigation" label="Hours per irrigation" unit="h" />
            <NumField form={en} set={setEn} k="irrigations" label="Irrigations" unit="per season" />
            <NumField form={en} set={setEn} k="tariff_per_kwh" label="Tariff" unit="per kWh" />
          </Box>
          <Typography variant="caption" color="text.secondary">Power is taken from the pump record or the input field; otherwise it is computed from flow and head. Fuel pumps: enter the fuel cost per kWh-equivalent.</Typography>
          <Button variant="contained" onClick={runEnergy}>Calculate</Button>
          {enOut && <><KeyValues data={{ ...enOut, method: undefined }} /><Typography variant="caption" color="text.secondary">{enOut.method}</Typography>
            <SaveExpense category="energy" amount={enOut.cost} note={`calculated pumping: ${enOut.energy_kwh} kWh (${enOut.power_kw} kW × ${enOut.pumping_hours} h) at ${en.tariff_per_kwh}/kWh`} farmOpts={farmOpts} allocOpts={allocOpts} /></>}
        </CardContent></Card></Grid>
      </Grid>
    </>
  );
}
