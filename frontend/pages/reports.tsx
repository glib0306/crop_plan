import { Button, Card, CardContent, Stack, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { DataTable, ErrorNote, PageHeader } from '../components/ui';
import { api, download, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

/** What each report contains, shown next to its name. */
const DESCRIPTIONS: Record<string, string> = {
  organization: 'Organisations and branches: users, farms, area, activity in the last 30 days',
  farms: 'Farm register', fields: 'Field register with areas',
  land_utilization: 'Field area allocated to active crops, utilisation %, past and current crops',
  land_parcels: 'Parcels with land use, ownership, elevation, slope and suitability',
  crop_distribution: 'Area and plants by crop', plant_population: 'Spacing and population per allocation',
  soil: 'Soil samples and test results', yield: 'Measured yields', harvest: 'Harvest records',
  production: 'Per allocation: harvested quantity, t/ha, variety potential and production batches',
  climate: 'Monthly climate summary per station', irrigation: 'Irrigation schedules and volumes',
  fertilizer: 'Fertiliser applications with nutrient amounts', greenhouse: 'Greenhouses with floor area and zones',
  hydroponics: 'Hydroponic systems: targets, channels, plant sites, readings and flags (30 days)',
  vertical_farming: 'Vertical farms: racks, shelves, growing area, area multiplier and plant capacity',
  intercropping: 'Intercropping systems and their crop combinations', rotation: 'Rotation plans and cycles',
  economics: 'Expenses and revenue entries', costs: 'Costs by farm, year and category',
  farm_performance: 'Per farm: allocations, area, measured yield, expenses and revenue',
  ai_recommendations: 'AI recommendations and their review status',
};

/** Reports (FR-032, SRS 13): view on screen, print or save as PDF, export CSV / Excel. */
export default function Reports() {
  const { can } = useAuth();
  const [reports, setReports] = useState<string[]>([]);
  const [view, setView] = useState<{ type: string; rows: any[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api('/reports').then(setReports).catch((e) => setError(errorText(e))); }, []);
  const show = (type: string) => api(`/reports/${type}`).then((rows) => setView({ type, rows })).catch((e) => setError(errorText(e)));

  return (
    <>
      <PageHeader title="Reports" subtitle="View a report on screen and print it or save it as PDF from the browser's print dialog, or export it as CSV or Excel. Exports are audit-logged." />
      <ErrorNote error={error} />
      <Card variant="outlined" className="no-print"><CardContent>
        <DataTable rows={reports.map((r) => ({ r }))} cols={[{ key: 'r', label: 'Report', render: (x) => <b>{x.r.replace(/_/g, ' ')}</b> },
          { key: 'd', label: 'Contents', render: (x) => <Typography variant="body2" color="text.secondary">{DESCRIPTIONS[x.r] || ''}</Typography> },
          { key: '_a', label: '', align: 'right', render: (x) => <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
            <Button size="small" onClick={() => show(x.r)}>View / print</Button>
            <Button size="small" disabled={!can('reports.export')} onClick={() => download(`/reports/${x.r}.csv`, `${x.r}.csv`).catch((e) => setError(errorText(e)))}>CSV</Button>
            <Button size="small" disabled={!can('reports.export')} onClick={() => download(`/reports/${x.r}.xlsx`, `${x.r}.xlsx`).catch((e) => setError(errorText(e)))}>Excel</Button>
          </Stack> }]} />
      </CardContent></Card>
      {view && <Card variant="outlined" sx={{ mt: 2 }} className="print-area"><CardContent>
        <Stack direction="row" sx={{ alignItems: 'center', mb: 1 }}>
          <Typography variant="h6" sx={{ flexGrow: 1 }}>{view.type.replace(/_/g, ' ')} <Typography component="span" variant="body2" color="text.secondary">· {view.rows.length} rows · {new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC</Typography></Typography>
          <Button className="no-print" variant="outlined" onClick={() => {
            api('/audit/export-event', { body: { entity: 'report', entity_id: view.type, format: 'print' } }).catch(() => undefined);
            document.body.classList.add('printing-report'); window.print(); document.body.classList.remove('printing-report');
          }}>Print / save as PDF</Button>
        </Stack>
        <DataTable rows={view.rows} cols={view.rows.length ? Object.keys(view.rows[0]).map((k) => ({ key: k, label: k.replace(/_/g, ' ') })) : []} empty="No data." />
        {view.rows.length >= 5000 && <Typography variant="caption">Screen view is limited to 5000 rows; use CSV or Excel for the full report.</Typography>}
      </CardContent></Card>}
    </>
  );
}
