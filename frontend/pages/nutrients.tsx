import { Alert, Box, Button, Card, CardContent, Checkbox, FormControlLabel, Grid, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { dateCol, numCol, opts, Picker, RecordManager, today, useFarmsAndAllocations } from '../components/records';
import { DataTable, ErrorNote, KeyValues, NumField, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';

export default function Nutrients() {
  const { allocOpts } = useFarmsAndAllocations();
  const [products, setProducts] = useState<any[]>([]);
  const [crops, setCrops] = useState<any[]>([]);
  const [calc, setCalc] = useState<any>({ area_ha: 1 });
  const [chosen, setChosen] = useState<number[]>([]);
  const [result, setResult] = useState<any>(null);
  const [plan, setPlan] = useState<number | null>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [balance, setBalance] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    api('/nutrients/products').then(setProducts).catch((e) => setError(errorText(e)));
    api('/crops?limit=200').then(setCrops).catch(() => undefined);
  }, [tick]);
  useEffect(() => { api('/nutrients/plans?limit=200').then(setPlans).catch(() => undefined); }, [tick]);
  useEffect(() => {
    if (!plan) { setBalance(null); return; }
    api(`/nutrients/plans/${plan}/balance`).then(setBalance).catch((e) => setError(errorText(e)));
  }, [plan, tick]);

  const run = async () => {
    setError(null);
    const body: any = { area_ha: calc.area_ha, crop_id: calc.crop_id, previous_legume: !!calc.previous_legume, product_ids: chosen };
    if (calc.n != null || calc.p2o5 != null || calc.k2o != null) body.target = { n: calc.n || 0, p2o5: calc.p2o5 || 0, k2o: calc.k2o || 0 };
    if (calc.p_mg_kg != null || calc.k_mg_kg != null || calc.organic_matter_pct != null) body.soil = { p_mg_kg: calc.p_mg_kg, k_mg_kg: calc.k_mg_kg, organic_matter_pct: calc.organic_matter_pct };
    try { setResult(await api('/nutrients/calculate', { body })); } catch (e) { setError(errorText(e)); }
  };

  const productOpts = opts(products, (p) => `${p.name} (${Number(p.n_pct)}-${Number(p.p2o5_pct)}-${Number(p.k2o_pct)})`);

  return (
    <>
      <PageHeader title="Fertiliser & nutrients" subtitle="Fertiliser quantities from crop requirement and soil test (FR-021). Sequential method: phosphate source first, then potash, then nitrogen top-up." />
      <ErrorNote error={error} />
      <Grid container spacing={2} sx={{ mb: 1 }}>
        <Grid item xs={12} md={5}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Calculator</Typography>
            <TextField select size="small" label="Crop (uses its N-P2O5-K2O requirement)" value={calc.crop_id || ''} onChange={(e) => setCalc({ ...calc, crop_id: Number(e.target.value) || undefined })}>
              <MenuItem value="">(enter target below)</MenuItem>{crops.map((c) => <MenuItem key={c.id} value={c.id}>{c.common_name}</MenuItem>)}</TextField>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1 }}>
              <NumField form={calc} set={setCalc} k="n" label="N" unit="kg/ha" />
              <NumField form={calc} set={setCalc} k="p2o5" label="P2O5" unit="kg/ha" />
              <NumField form={calc} set={setCalc} k="k2o" label="K2O" unit="kg/ha" />
              <NumField form={calc} set={setCalc} k="p_mg_kg" label="Soil P (Olsen)" unit="mg/kg" />
              <NumField form={calc} set={setCalc} k="k_mg_kg" label="Soil K" unit="mg/kg" />
              <NumField form={calc} set={setCalc} k="organic_matter_pct" label="OM" unit="%" />
              <NumField form={calc} set={setCalc} k="area_ha" label="Area" unit="ha" />
            </Box>
            <FormControlLabel control={<Checkbox checked={!!calc.previous_legume} onChange={(e) => setCalc({ ...calc, previous_legume: e.target.checked })} />} label="Previous crop was a legume (N credit)" />
            <TextField select size="small" label="Products to use (empty = all)" SelectProps={{ multiple: true, value: chosen, onChange: (e: any) => setChosen(e.target.value) }}>
              {productOpts.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}</TextField>
            <Button variant="contained" onClick={run}>Calculate</Button>
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={7}>
          {result && <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Recommendation</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Target after soil adjustment: N {result.adjusted.target.n}, P2O5 {result.adjusted.target.p2o5}, K2O {result.adjusted.target.k2o} kg/ha
            </Typography>
            {(result.adjusted.notes || []).map((n: string) => <Alert key={n} severity="info" sx={{ mb: 0.5 }}>{n}</Alert>)}
            {(result.plan.warnings || []).map((w: string) => <Alert key={w} severity="warning" sx={{ mb: 0.5 }}>{w}</Alert>)}
            <DataTable rows={result.plan.lines} cols={[{ key: 'product', label: 'Product' }, numCol('kg_per_ha', 'kg/ha', 1), numCol('kg_total', 'kg total', 1),
              { key: 'supplies', label: 'Supplies N-P-K kg/ha', render: (r) => `${r.supplies.n} / ${r.supplies.p2o5} / ${r.supplies.k2o}` }, numCol('cost', 'Cost', 2)]} />
            <Box sx={{ mt: 1 }}><KeyValues data={{ total_cost: result.plan.total_cost, method: result.plan.method }} /></Box>
          </CardContent></Card>}
        </Grid>
      </Grid>

      <RecordManager title="Fertiliser products" perm="nutrients.create" list={`/nutrients/products?_=${tick}`} create="/nutrients/products"
        fields={[{ k: 'name', label: 'Name', required: true }, { k: 'form', label: 'Form' }, { k: 'n_pct', label: 'N', type: 'number', unit: '%', required: true, default: 0 },
          { k: 'p2o5_pct', label: 'P2O5', type: 'number', unit: '%', required: true, default: 0 }, { k: 'k2o_pct', label: 'K2O', type: 'number', unit: '%', required: true, default: 0 },
          { k: 'price_per_kg', label: 'Price', type: 'number', unit: 'per kg' }]}
        cols={[{ key: 'name', label: 'Product' }, { key: 'form', label: 'Form' }, numCol('n_pct', 'N %', 1), numCol('p2o5_pct', 'P2O5 %', 1), numCol('k2o_pct', 'K2O %', 1),
          numCol('price_per_kg', 'Price/kg', 3), { key: 'organization_id', label: 'Scope', render: (r) => (r.organization_id ? 'organisation' : 'reference') }]} />

      <RecordManager title="Fertiliser plans" perm="nutrients.create" list={`/nutrients/plans?limit=200&_=${tick}`} create="/nutrients/plans" remove={(r) => `/nutrients/plans/${r.id}`}
        onSelect={(r) => setPlan(r.id)} note="Click a plan to record applications and see planned vs applied nutrients."
        fields={[{ k: 'allocation_id', label: 'Allocation', type: 'select', options: allocOpts, required: true }, { k: 'name', label: 'Name', required: true },
          { k: 'method', label: 'Method', type: 'select', options: ['broadcast', 'banded', 'fertigation', 'foliar'], required: true, default: 'broadcast' },
          { k: 'n_target_kg_ha', label: 'N target', type: 'number', unit: 'kg/ha' }, { k: 'p2o5_target_kg_ha', label: 'P2O5 target', type: 'number', unit: 'kg/ha' },
          { k: 'k2o_target_kg_ha', label: 'K2O target', type: 'number', unit: 'kg/ha' }]}
        cols={[{ key: 'name', label: 'Plan' }, { key: 'allocation_id', label: 'Allocation' }, { key: 'method', label: 'Method' }, numCol('n_target_kg_ha', 'N', 0),
          numCol('p2o5_target_kg_ha', 'P2O5', 0), numCol('k2o_target_kg_ha', 'K2O', 0), { key: 'status', label: 'Status' }]}
        actions={(r, reload) => r.status === 'draft' ? <Button size="small" onClick={() => api(`/nutrients/plans/${r.id}`, { method: 'PUT', body: { status: 'approved' } }).then(() => { reload(); setTick((t) => t + 1); }).catch((e) => setError(errorText(e)))}>Approve</Button> : null} />

      <Picker label="Plan" value={plan} onChange={(v) => setPlan(v ? Number(v) : null)} options={opts(plans, (p) => `${p.name} (allocation #${p.allocation_id})`)} />
      {plan && <>
        <RecordManager title="Applications" perm="nutrients.create" list={`/nutrients/applications?fertilizer_plan_id=${plan}&_=${tick}`} create="/nutrients/applications"
          remove={(r) => `/nutrients/applications/${r.id}`} fixed={{ fertilizer_plan_id: plan }}
          fields={[{ k: 'product_id', label: 'Product', type: 'select', options: productOpts, required: true }, { k: 'quantity_kg', label: 'Quantity', type: 'number', unit: 'kg', required: true },
            { k: 'planned_date', label: 'Planned', type: 'date', default: today() }, { k: 'applied_date', label: 'Applied', type: 'date' }, { k: 'growth_stage', label: 'Growth stage' }]}
          cols={[{ key: 'product_id', label: 'Product', render: (r) => (products.find((p) => p.id === r.product_id) || {}).name || r.product_id }, numCol('quantity_kg', 'kg', 2),
            dateCol('planned_date', 'Planned'), dateCol('applied_date', 'Applied'), { key: 'growth_stage', label: 'Stage' }]} />
        {balance && <Card variant="outlined"><CardContent>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Nutrient balance – {balance.crop}, {Number(balance.area_ha).toFixed(2)} ha</Typography>
          <DataTable rows={[{ k: 'Target', ...balance.target }, { k: 'Planned', ...balance.planned_kg_ha }, { k: 'Applied', ...balance.applied_kg_ha }]}
            cols={[{ key: 'k', label: 'kg/ha' }, numCol('n', 'N', 1), numCol('p2o5', 'P2O5', 1), numCol('k2o', 'K2O', 1)]} />
          {balance.removal_balance ? <Box sx={{ mt: 1 }}><KeyValues data={balance.removal_balance.balance || {}} /></Box>
            : <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{balance.note}</Typography>}
        </CardContent></Card>}
      </>}
    </>
  );
}
