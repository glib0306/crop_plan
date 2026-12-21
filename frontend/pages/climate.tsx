import { Alert, Box, Button, Card, CardContent, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { dateCol, numCol, opts, Picker, RecordManager, today, useFarmsAndAllocations } from '../components/records';
import { DataTable, ErrorNote, PageHeader } from '../components/ui';
import { api, errorText, readSpreadsheet } from '../lib/api';
import { useAuth } from '../lib/auth';

const CSV_COLUMNS = ['observed_on', 'tmin_c', 'tmax_c', 'rh_pct', 'rain_mm', 'wind_m_s', 'solar_mj_m2', 'et0_mm'];

/** Parse pasted CSV with a header row. Empty cells become undefined; non-numeric numbers are left as text so the server reports the row. */
function parseCsv(text: string) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error('paste a header line and at least one data line');
  const head = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const unknown = head.filter((h) => CSV_COLUMNS.indexOf(h) < 0);
  if (unknown.length) throw new Error(`unknown column(s): ${unknown.join(', ')}. Allowed: ${CSV_COLUMNS.join(', ')}`);
  if (head.indexOf('observed_on') < 0) throw new Error('observed_on column is required');
  return lines.slice(1).map((l) => {
    const cells = l.split(',');
    const row: any = {};
    head.forEach((h, i) => {
      const c = (cells[i] || '').trim();
      if (c === '') return;
      row[h] = h === 'observed_on' ? c : isFinite(Number(c)) ? Number(c) : c;
    });
    return row;
  });
}

export default function Climate() {
  const { can } = useAuth();
  const { farmOpts } = useFarmsAndAllocations();
  const [stations, setStations] = useState<any[]>([]);
  const [station, setStation] = useState<number | null>(null);
  const [summary, setSummary] = useState<any>(null);
  const [csv, setCsv] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => { api('/climate/stations?limit=200').then(setStations).catch((e) => setError(errorText(e))); }, [tick]);
  useEffect(() => {
    if (!station) { setSummary(null); return; }
    api(`/climate/stations/${station}/summary`).then(setSummary).catch((e) => setError(errorText(e)));
  }, [station, tick]);

  const importCsv = async () => {
    setError(null); setMsg(null);
    try {
      const rows = parseCsv(csv);
      const r = await api(`/climate/stations/${station}/import`, { body: { rows } });
      setMsg(`Imported ${r.imported} day(s). Existing days were updated.`);
      setCsv(''); setTick(tick + 1);
    } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="Climate" subtitle="Local weather stations and daily observations (FR-019). Mean temperature, growing degree days (base 10 °C, cap 30 °C), frost and Hargreaves ET0 are derived on save." />
      <ErrorNote error={error} />
      <RecordManager title="Weather stations" perm="climate.create" list={`/climate/stations?limit=200&_=${tick}`} create="/climate/stations"
        remove={(r) => `/climate/stations/${r.id}`} onSelect={(r) => setStation(r.id)}
        fields={[{ k: 'name', label: 'Name', required: true }, { k: 'farm_id', label: 'Farm', type: 'select', options: farmOpts },
          { k: 'latitude', label: 'Latitude', type: 'number', required: true }, { k: 'longitude', label: 'Longitude', type: 'number', required: true },
          { k: 'elevation_m', label: 'Elevation', type: 'number', unit: 'm' }, { k: 'source', label: 'Source', default: 'manual' }]}
        cols={[{ key: 'name', label: 'Station' }, numCol('latitude', 'Lat', 5), numCol('longitude', 'Lng', 5), numCol('elevation_m', 'Elev. m', 1), { key: 'source', label: 'Source' }]}
        note="Click a station to see and enter its observations." />

      <Picker label="Station" value={station} onChange={(v) => setStation(v ? Number(v) : null)} options={opts(stations, (s) => s.name)} />

      {station && <>
        {summary && (
          <Card variant="outlined" sx={{ mb: 2 }}><CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Monthly summary ({summary.days} days)</Typography>
            <DataTable rows={summary.monthly} cols={[{ key: 'month', label: 'Month' }, numCol('days', 'Days', 0),
              numCol('tmean_c', 'Mean °C', 1), numCol('rain_mm', 'Rain mm', 1), numCol('et0_mm', 'ET0 mm', 1), numCol('water_balance_mm', 'Rain − ET0', 1),
              numCol('gdd', 'GDD', 0), numCol('frost_days', 'Frost days', 0)]} empty="No observations yet." />
          </CardContent></Card>
        )}

        <RecordManager title="Daily observations" perm="climate.create" list={`/climate/observations?station_id=${station}&_=${tick}`} create="/climate/observations"
          remove={(r) => `/climate/observations/${r.id}`} fixed={{ station_id: station }}
          fields={[{ k: 'observed_on', label: 'Date', type: 'date', required: true, default: today() }, { k: 'tmin_c', label: 'Min', type: 'number', unit: '°C' },
            { k: 'tmax_c', label: 'Max', type: 'number', unit: '°C' }, { k: 'rh_pct', label: 'RH', type: 'number', unit: '%' }, { k: 'rain_mm', label: 'Rain', type: 'number', unit: 'mm' },
            { k: 'wind_m_s', label: 'Wind', type: 'number', unit: 'm/s' }, { k: 'solar_mj_m2', label: 'Solar', type: 'number', unit: 'MJ/m²' }]}
          cols={[dateCol('observed_on', 'Date'), numCol('tmin_c', 'Min', 1), numCol('tmax_c', 'Max', 1), numCol('tmean_c', 'Mean', 1), numCol('rain_mm', 'Rain', 1),
            numCol('et0_mm', 'ET0', 2), numCol('gdd', 'GDD', 1), { key: 'frost', label: 'Frost', render: (r) => (Number(r.frost) ? 'yes' : '') }]} />

        {can('climate.import') && (
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Import observations (CSV or Excel)</Typography>
            <Typography variant="body2" color="text.secondary">
              Header row with any of: {CSV_COLUMNS.join(', ')}. Dates as YYYY-MM-DD (Excel date cells are converted). An .xlsx file is read from its first sheet and shown below as CSV for checking. Every row is checked first; if any row is invalid nothing is imported.
            </Typography>
            {msg && <Alert severity="success">{msg}</Alert>}
            <TextField multiline minRows={5} size="small" placeholder={'observed_on,tmin_c,tmax_c,rain_mm\n2024-05-01,11.2,24.8,0\n2024-05-02,12.0,22.1,6.4'}
              value={csv} onChange={(e) => setCsv(e.target.value)} sx={{ fontFamily: 'monospace' }} />
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button variant="outlined" component="label">Load CSV or .xlsx<input hidden type="file" accept=".csv,text/csv,.xlsx" onChange={async (e) => {
                const f = e.target.files && e.target.files[0];
                e.target.value = '';
                if (!f) return;
                setError(null);
                if (!/\.xlsx$/i.test(f.name)) { f.text().then(setCsv); return; }
                try {
                  const x = await readSpreadsheet(f);
                  const cols = x.header.filter(Boolean);
                  const cell = (v: any) => { const t = v == null ? '' : String(v); if (/[,\n]/.test(t)) throw new Error(`a cell contains a comma or line break: "${t.slice(0, 30)}"`); return t; };
                  setCsv([cols.join(','), ...x.rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n'));
                  setMsg(`Read ${x.row_count} row(s) from sheet "${x.sheet}"${x.sheets.length > 1 ? ` (first of ${x.sheets.length} sheets)` : ''}. Check them, then import.`);
                } catch (err) { setError(errorText(err)); }
              }} /></Button>
              <Button variant="contained" disabled={!csv.trim()} onClick={importCsv}>Validate and import</Button>
            </Box>
          </CardContent></Card>
        )}
      </>}
    </>
  );
}
