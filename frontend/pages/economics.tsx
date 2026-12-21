import { Alert, Box, Button, Card, CardContent, Grid, Tab, Tabs, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import CostCalculators from '../components/CostCalculators';
import { dateCol, numCol, RecordManager, today, useFarmsAndAllocations } from '../components/records';
import { DataTable, ErrorNote, NumField, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';

const COSTS = ['seed', 'fertilizer', 'irrigation', 'labor', 'machinery', 'energy', 'chemical', 'other'];
const blank = (name: string) => ({ name, area_ha: 1, yield_t_ha: 5, price_per_t: 250, costs_per_ha: { seed: 100, fertilizer: 200, labor: 150 } as Record<string, number> });

export default function Economics() {
  const { farmOpts, allocOpts } = useFarmsAndAllocations();
  const [tab, setTab] = useState(0);
  const [scen, setScen] = useState<any[]>([blank('Scenario A'), blank('Scenario B')]);
  const [results, setResults] = useState<any[] | null>(null);
  const [summary, setSummary] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (tab === 0) api('/economics/summary').then(setSummary).catch((e) => setError(errorText(e))); }, [tab]);

  const setS = (i: number, v: any) => setScen(scen.map((s, j) => (j === i ? v : s)));
  const run = async () => {
    setError(null);
    try { setResults(await api('/economics/scenario', { body: { scenarios: scen } })); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="Farm economics" subtitle="Production costs, revenue and gross margin (FR-024). Totals are kept per currency; nothing is converted." />
      <ErrorNote error={error} />
      <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }}><Tab label="Actuals" /><Tab label="Expenses" /><Tab label="Revenue" /><Tab label="Scenario planner" /><Tab label="Cost calculators" /></Tabs>
      {tab === 4 && <CostCalculators farmOpts={farmOpts} allocOpts={allocOpts} />}

      {tab === 0 && summary && <>
        {summary.note && <Alert severity="info" sx={{ mb: 2 }}>{summary.note}</Alert>}
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {summary.totals.map((t: any) => (
            <Grid item xs={12} md={4} key={t.currency}><Card variant="outlined"><CardContent>
              <Typography variant="caption" color="text.secondary">{t.currency}</Typography>
              <Typography variant="h6">Gross margin {t.gross_margin.toLocaleString(undefined, { maximumFractionDigits: 0 })}</Typography>
              <Typography variant="body2" color="text.secondary">Revenue {t.revenue.toLocaleString()} · Costs {t.cost.toLocaleString()}</Typography>
            </CardContent></Card></Grid>
          ))}
        </Grid>
        <Card variant="outlined"><CardContent>
          <DataTable rows={summary.lines} cols={[{ key: 'crop', label: 'Crop' }, { key: 'field', label: 'Field' }, { key: 'currency', label: 'Cur.' },
            numCol('cost_total', 'Costs', 2), numCol('revenue_total', 'Revenue', 2), numCol('gross_margin', 'Gross margin', 2), numCol('gross_margin_per_ha', 'GM / ha', 2),
            { key: 'costs_by_category', label: 'Cost breakdown', render: (r) => Object.entries(r.costs_by_category).map(([k, v]) => `${k} ${v}`).join(', ') }]}
            empty="No expenses or revenue recorded yet." />
        </CardContent></Card>
      </>}

      {tab === 1 && <RecordManager title="Expenses" perm="economics.create" list="/economics/expenses?limit=500" create="/economics/expenses" remove={(r) => `/economics/expenses/${r.id}`}
        fields={[{ k: 'farm_id', label: 'Farm', type: 'select', options: farmOpts, required: true }, { k: 'allocation_id', label: 'Allocation (blank = overhead)', type: 'select', options: allocOpts },
          { k: 'category', label: 'Category', type: 'select', options: COSTS, required: true, default: 'seed' }, { k: 'incurred_on', label: 'Date', type: 'date', required: true, default: today() },
          { k: 'amount', label: 'Amount', type: 'number', required: true }, { k: 'currency', label: 'Currency', required: true, default: 'USD' }, { k: 'notes', label: 'Notes' }]}
        cols={[dateCol('incurred_on', 'Date'), { key: 'category', label: 'Category' }, { key: 'allocation_id', label: 'Allocation' }, numCol('amount', 'Amount', 2), { key: 'currency', label: 'Cur.' }, { key: 'notes', label: 'Notes' }]} />}

      {tab === 2 && <RecordManager title="Revenue" perm="economics.create" list="/economics/revenues?limit=500" create="/economics/revenues" remove={(r) => `/economics/revenues/${r.id}`}
        fields={[{ k: 'farm_id', label: 'Farm', type: 'select', options: farmOpts, required: true }, { k: 'allocation_id', label: 'Allocation', type: 'select', options: allocOpts },
          { k: 'received_on', label: 'Date', type: 'date', required: true, default: today() }, { k: 'quantity_kg', label: 'Quantity', type: 'number', unit: 'kg' },
          { k: 'amount', label: 'Amount', type: 'number', required: true }, { k: 'currency', label: 'Currency', required: true, default: 'USD' }, { k: 'buyer', label: 'Buyer' }]}
        cols={[dateCol('received_on', 'Date'), { key: 'allocation_id', label: 'Allocation' }, numCol('quantity_kg', 'kg', 1), numCol('amount', 'Amount', 2), { key: 'currency', label: 'Cur.' }, { key: 'buyer', label: 'Buyer' }]} />}

      {tab === 3 && <>
        <Grid container spacing={2}>
          {scen.map((s, i) => (
            <Grid item xs={12} md={6} key={i}><Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1 }}>
              <TextField size="small" label="Name" value={s.name} onChange={(e) => setS(i, { ...s, name: e.target.value })} />
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1 }}>
                <NumField form={s} set={(v) => setS(i, v)} k="area_ha" label="Area" unit="ha" />
                <NumField form={s} set={(v) => setS(i, v)} k="yield_t_ha" label="Yield" unit="t/ha" />
                <NumField form={s} set={(v) => setS(i, v)} k="price_per_t" label="Price" unit="per t" />
              </Box>
              <Typography variant="caption" color="text.secondary">Costs per ha</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1 }}>
                {COSTS.map((c) => <NumField key={c} form={s.costs_per_ha} set={(v) => setS(i, { ...s, costs_per_ha: v })} k={c} label={c} />)}
              </Box>
            </CardContent></Card></Grid>
          ))}
        </Grid>
        <Box sx={{ display: 'flex', gap: 1, my: 2 }}>
          <Button variant="contained" onClick={run}>Compare</Button>
          {scen.length < 4 && <Button onClick={() => setScen([...scen, blank(`Scenario ${String.fromCharCode(65 + scen.length)}`)])}>Add scenario</Button>}
          {scen.length > 1 && <Button onClick={() => setScen(scen.slice(0, -1))}>Remove last</Button>}
        </Box>
        {results && <>
          <Card variant="outlined" sx={{ mb: 2 }}><CardContent>
            <DataTable rows={results} cols={[{ key: 'name', label: 'Scenario' }, numCol('revenue_per_ha', 'Revenue/ha', 0), numCol('cost_per_ha', 'Cost/ha', 0),
              numCol('gross_margin_per_ha', 'GM/ha', 0), numCol('gross_margin_total', 'GM total', 0), numCol('margin_pct', 'Margin %', 1),
              numCol('breakeven_yield_t_ha', 'Break-even t/ha', 2), numCol('breakeven_price_per_t', 'Break-even price', 1)]} />
          </CardContent></Card>
          <Grid container spacing={2}>
            {results.map((r) => (
              <Grid item xs={12} md={6} key={r.name}><Card variant="outlined"><CardContent>
                <Typography variant="subtitle2">{r.name}: gross margin per ha at ±20% yield and price</Typography>
                <DataTable rows={r.sensitivity.map((row: any) => ({ y: `yield ${row.yield_change_pct > 0 ? '+' : ''}${row.yield_change_pct}%`,
                  ...Object.fromEntries(row.by_price_change.map((p: any) => [`p${p.price_change_pct}`, p.gross_margin_per_ha])) }))}
                  cols={[{ key: 'y', label: '' }, numCol('p-20', 'price −20%', 0), numCol('p0', 'price ±0', 0), numCol('p20', 'price +20%', 0)]} />
              </CardContent></Card></Grid>
            ))}
          </Grid>
        </>}
      </>}
    </>
  );
}
