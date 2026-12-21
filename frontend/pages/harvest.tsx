import { Alert, Box, Card, CardContent, Grid, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { dateCol, numCol, Picker, RecordManager, today, useFarmsAndAllocations } from '../components/records';
import { DataTable, ErrorNote, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';

const PRESSURE = ['none', 'low', 'medium', 'high'];

export default function Harvest() {
  const { allocOpts, farms } = useFarmsAndAllocations();
  const [alloc, setAlloc] = useState<number | null>(null);
  const [tab, setTab] = useState(0);
  const [summary, setSummary] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [farmId, setFarmId] = useState<number | ''>('');
  const [year, setYear] = useState<number | ''>('');
  const [history, setHistory] = useState<any>(null);

  useEffect(() => {
    const q = `?${farmId ? `farm_id=${farmId}&` : ''}${year ? `year=${year}` : ''}`;
    if (tab === 1) api(`/harvest/summary${q}`).then(setSummary).catch((e) => setError(errorText(e)));
    if (tab === 3) api(`/harvest/history${farmId ? `?farm_id=${farmId}` : ''}`).then(setHistory).catch((e) => setError(errorText(e)));
  }, [tab, farmId, year]);
  const thisYear = new Date().getFullYear();
  const filters = (withYear: boolean) => (
    <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
      <TextField select size="small" label="Farm" value={farmId} onChange={(e) => setFarmId(e.target.value === '' ? '' : Number(e.target.value))} sx={{ minWidth: 220 }}>
        <MenuItem value="">(all farms)</MenuItem>{farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
      {withYear && <TextField select size="small" label="Year" value={year} onChange={(e) => setYear(e.target.value === '' ? '' : Number(e.target.value))} sx={{ minWidth: 120 }}>
        <MenuItem value="">(all years)</MenuItem>{Array.from({ length: 15 }, (_, i) => thisYear - i).map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}</TextField>}
    </Box>
  );
  const crops: string[] = history ? Array.from(new Set<string>(history.rows.map((r: any) => r.crop))).sort() : [];

  return (
    <>
      <PageHeader title="Planting, growth & harvest" subtitle="Field records per crop allocation and measured yield analysis (FR-022, FR-023). Measured yields are stored separately from AI predictions." />
      <ErrorNote error={error} />
      <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }}><Tab label="Records" /><Tab label="Yield analysis" /><Tab label="Production batches" /><Tab label="History" /></Tabs>

      {tab === 0 && <>
        <Picker label="Crop allocation" value={alloc} onChange={(v) => setAlloc(v ? Number(v) : null)} options={allocOpts} width={420} />
        {alloc && <Grid container spacing={2}>
          <Grid item xs={12} lg={6}>
            <RecordManager title="Planting" perm="operations.create" list={`/harvest/planting-records?allocation_id=${alloc}`} create="/harvest/planting-records"
              remove={(r) => `/harvest/planting-records/${r.id}`} fixed={{ allocation_id: alloc }}
              fields={[{ k: 'planted_on', label: 'Planted on', type: 'date', required: true, default: today() }, { k: 'seed_lot', label: 'Seed lot' },
                { k: 'seed_quantity_kg', label: 'Seed', type: 'number', unit: 'kg' }, { k: 'plants_established', label: 'Plants established', type: 'number' }]}
              cols={[dateCol('planted_on', 'Date'), { key: 'seed_lot', label: 'Lot' }, numCol('seed_quantity_kg', 'Seed kg', 2), numCol('plants_established', 'Plants', 0)]} />
            <RecordManager title="Growth observations" perm="operations.create" list={`/harvest/growth-observations?allocation_id=${alloc}`} create="/harvest/growth-observations"
              remove={(r) => `/harvest/growth-observations/${r.id}`} fixed={{ allocation_id: alloc }}
              fields={[{ k: 'observed_on', label: 'Date', type: 'date', required: true, default: today() }, { k: 'growth_stage', label: 'Stage' },
                { k: 'plant_height_cm', label: 'Height', type: 'number', unit: 'cm' }, { k: 'canopy_cover_pct', label: 'Canopy', type: 'number', unit: '%' },
                { k: 'pest_pressure', label: 'Pests', type: 'select', options: PRESSURE }, { k: 'disease_pressure', label: 'Disease', type: 'select', options: PRESSURE },
                { k: 'notes', label: 'Notes' }]}
              cols={[dateCol('observed_on', 'Date'), { key: 'growth_stage', label: 'Stage' }, numCol('plant_height_cm', 'Height cm', 1), numCol('canopy_cover_pct', 'Canopy %', 0),
                { key: 'pest_pressure', label: 'Pests' }, { key: 'disease_pressure', label: 'Disease' }]} />
          </Grid>
          <Grid item xs={12} lg={6}>
            <RecordManager title="Harvest events" perm="harvest.create" list={`/harvest/records?allocation_id=${alloc}`} create="/harvest/records"
              remove={(r) => `/harvest/records/${r.id}`} fixed={{ allocation_id: alloc }}
              fields={[{ k: 'harvested_on', label: 'Date', type: 'date', required: true, default: today() }, { k: 'quantity_kg', label: 'Quantity', type: 'number', unit: 'kg', required: true },
                { k: 'grade', label: 'Grade' }, { k: 'moisture_pct', label: 'Moisture', type: 'number', unit: '%' }]}
              cols={[dateCol('harvested_on', 'Date'), numCol('quantity_kg', 'kg', 1), { key: 'grade', label: 'Grade' }, numCol('moisture_pct', 'Moisture %', 1)]} />
            <RecordManager title="Measured yield (actual)" perm="harvest.create" list={`/harvest/yields?allocation_id=${alloc}`} create="/harvest/yields"
              remove={(r) => `/harvest/yields/${r.id}`} fixed={{ allocation_id: alloc }}
              note="Yield in t/ha is computed from kg and the measured area (kg/m² × 10)."
              fields={[{ k: 'measured_on', label: 'Date', type: 'date', required: true, default: today() }, { k: 'area_m2', label: 'Measured area', type: 'number', unit: 'm²', required: true },
                { k: 'yield_kg', label: 'Yield', type: 'number', unit: 'kg', required: true },
                { k: 'method', label: 'Method', type: 'select', options: ['full_harvest', 'sample_cut', 'estimate'], required: true, default: 'full_harvest' }]}
              cols={[dateCol('measured_on', 'Date'), numCol('area_m2', 'Area m²', 1), numCol('yield_kg', 'kg', 1), numCol('yield_t_ha', 't/ha', 2), { key: 'method', label: 'Method' }]} />
          </Grid>
        </Grid>}
      </>}

      {tab === 1 && filters(true)}
      {tab === 1 && summary && <>
        <Alert severity="info" sx={{ mb: 2 }}>Actual yield comes from measured records only. The predicted column shows the most recent AI yield estimate for the same allocation, where one was made.</Alert>
        <Card variant="outlined" sx={{ mb: 2 }}><CardContent>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>By allocation</Typography>
          <DataTable rows={summary.allocations} cols={[{ key: 'crop', label: 'Crop' }, { key: 'variety', label: 'Variety' }, { key: 'field', label: 'Field' },
            numCol('measured_area_m2', 'Measured m²', 0), numCol('yield_kg', 'kg', 0), numCol('yield_t_ha', 'Actual t/ha', 2), numCol('yield_t_acre', 't/acre', 2),
            numCol('predicted_t_ha', 'Predicted t/ha', 2), { key: 'prediction_error_pct', label: 'Prediction error', align: 'right', render: (r) => (r.prediction_error_pct == null ? '–' : `${r.prediction_error_pct > 0 ? '+' : ''}${r.prediction_error_pct}%`) }]}
            empty="No measured yields yet." />
        </CardContent></Card>
        <Grid container spacing={2}>
          {[['by_crop', 'crop', 'By crop'], ['by_variety', 'variety', 'By variety'], ['by_field', 'field', 'By field']].map(([k, key, title]) => (
            <Grid item xs={12} md={4} key={k}><Card variant="outlined"><CardContent>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{title}</Typography>
              <DataTable rows={summary[k]} cols={[{ key, label: key }, numCol('allocations', 'n', 0), numCol('total_t', 'Total t', 2), numCol('yield_t_ha', 't/ha', 2)]} />
            </CardContent></Card></Grid>
          ))}
        </Grid>
      </>}

      {tab === 3 && filters(false)}
      {tab === 3 && history && <>
        <Alert severity="info" sx={{ mb: 2 }}>{history.note} Yield per year is the measured kg over the measured area of that year; change is against the same crop the year before.</Alert>
        <Card variant="outlined" sx={{ mb: 2 }}><CardContent>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Yield by crop and year (t/ha)</Typography>
          {history.years.length === 0 ? <Typography variant="body2" color="text.secondary">No measured yields yet.</Typography> :
            <DataTable rows={crops.map((c) => ({ crop: c, ...Object.fromEntries(history.rows.filter((r: any) => r.crop === c).map((r: any) => [`y${r.year}`, r])) }))}
              cols={[{ key: 'crop', label: 'Crop' }, ...history.years.map((y: number) => ({ key: `y${y}`, label: String(y), align: 'right' as const, render: (row: any) => {
                const r = row[`y${y}`];
                if (!r || r.yield_t_ha == null) return '–';
                const ch = r.change_vs_previous_pct;
                return <span>{r.yield_t_ha}{ch != null && <Typography component="span" variant="caption" sx={{ ml: 0.5, color: ch >= 0 ? 'success.main' : 'error.main' }}>{ch >= 0 ? '+' : ''}{ch}%</Typography>}</span>;
              } }))]} />}
        </CardContent></Card>
        <Grid container spacing={2}>
          <Grid item xs={12} md={8}><Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Detail</Typography>
            <DataTable rows={history.rows} cols={[{ key: 'year', label: 'Year' }, { key: 'crop', label: 'Crop' }, numCol('allocations', 'Allocations', 0), numCol('measured_area_ha', 'Measured ha', 2),
              numCol('yield_t_ha', 't/ha', 2), { key: 'change_vs_previous_pct', label: 'vs previous year', align: 'right', render: (r) => (r.change_vs_previous_pct == null ? '–' : `${r.change_vs_previous_pct > 0 ? '+' : ''}${r.change_vs_previous_pct}%`) },
              numCol('harvested_t', 'Harvested t', 2)]} />
          </CardContent></Card></Grid>
          <Grid item xs={12} md={4}><Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Total harvested per year</Typography>
            <DataTable rows={history.totals} cols={[{ key: 'year', label: 'Year' }, numCol('crops', 'Crops', 0), numCol('harvested_t', 'Harvested t', 2)]} />
          </CardContent></Card></Grid>
        </Grid>
      </>}

      {tab === 2 && <RecordManager title="Production batches" perm="harvest.create" list="/production-batches?limit=200" create="/production-batches" remove={(r) => `/production-batches/${r.id}`}
        update={(r) => `/production-batches/${r.id}`} note="Field batches link to an allocation; greenhouse, hydroponic, aquaponic and vertical-farm cycles are managed on the facility pages and listed here too." 
        fields={[{ k: 'batch_code', label: 'Batch code', required: true }, { k: 'allocation_id', label: 'Allocation', type: 'select', options: allocOpts },
          { k: 'start_date', label: 'Start', type: 'date', required: true, default: today() }, { k: 'end_date', label: 'End', type: 'date' },
          { k: 'units_produced', label: 'Units produced', type: 'number' }, { k: 'unit', label: 'Unit', default: 'kg' }]}
        cols={[{ key: 'batch_code', label: 'Batch' }, { key: 'allocation_id', label: 'Allocation / facility', render: (r) => r.allocation_id ? `#${r.allocation_id}` : r.facility_type ? `${String(r.facility_type).replace('_', ' ')} #${r.facility_id}` : '–' },
          { key: 'crop_name', label: 'Crop' }, { key: 'status', label: 'Status' }, dateCol('start_date', 'Start'), dateCol('end_date', 'End'),
          numCol('units_produced', 'Produced', 2), { key: 'unit', label: 'Unit' }]} />}
    </>
  );
}
