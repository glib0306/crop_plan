import { Alert, Box, Card, CardContent, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import HomeIcon from '@mui/icons-material/Home';
import Link from 'next/link';
import { useRouter } from 'next/router';
import React from 'react';
import { navFor } from '../lib/nav';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  const router = useRouter();
  const nav = navFor(router.pathname);
  const Icon = nav.Icon;
  return (
    <Box sx={{ display: 'flex', alignItems: { xs: 'center', md: 'flex-start' }, gap: 2, mb: 2.5, flexWrap: { xs: 'wrap', md: 'nowrap' } }}>
      <Box sx={{ width: 52, height: 52, borderRadius: 3, display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main',
        background: 'linear-gradient(135deg, #E6F4E3 0%, #CFEACB 100%)', border: '1px solid #C6E3C1' }}>
        <Icon sx={{ fontSize: 30 }} />
      </Box>
      <Box sx={{ flexGrow: 1, minWidth: 0, alignSelf: 'center' }}>
        <Typography variant="h5" component="h1" sx={{ fontSize: 26, lineHeight: 1.2 }}>{title}</Typography>
        {subtitle && <Typography variant="body2" sx={{ color: 'primary.dark', mt: 0.25 }}>{subtitle}</Typography>}
      </Box>
      {actions && <Box sx={{ alignSelf: 'center', flexShrink: 0 }}>{actions}</Box>}
      {router.pathname !== '/' && (
        <Box component="nav" aria-label="breadcrumb" sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'center', gap: 0.75, fontSize: 14, color: 'text.secondary', flexShrink: 0, mt: 0.5, maxWidth: 360 }}>
          <HomeIcon sx={{ fontSize: 18, color: 'primary.dark' }} />
          <Link href="/"><a style={{ color: 'inherit', textDecoration: 'none' }}>Home</a></Link>
          <ChevronRightIcon sx={{ fontSize: 18 }} />
          {nav.href !== router.pathname && nav.label ? <><Link href={nav.href}><a style={{ color: 'inherit', textDecoration: 'none' }}>{nav.label}</a></Link><ChevronRightIcon sx={{ fontSize: 18 }} /></> : null}
          <Typography component="span" sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary' }} noWrap>{title}</Typography>
        </Box>
      )}
    </Box>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? <Alert severity="error" sx={{ mb: 2, whiteSpace: 'pre-wrap' }}>{error}</Alert> : null;
}

/** Grid for a row of Stat tiles: two per row on a phone, as many as fit on wider screens. */
export const statGrid = {
  display: 'grid', gap: { xs: 1, sm: 1.5 }, mb: 2,
  gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(auto-fit, minmax(178px, 1fr))' },
} as const;

/** KPI tile: optional coloured icon, label, big value and a short hint. On a phone the icon sits above the text. */
export function Stat({ label, value, hint, icon, tone = 'green' }: { label: string; value: React.ReactNode; hint?: string; icon?: React.ReactNode; tone?: keyof typeof TONES }) {
  const t = TONES[tone];
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent sx={{ py: { xs: 1.25, sm: 1.75 }, px: { xs: 1.5, sm: 2 }, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: { xs: 1, sm: 1.5 }, alignItems: 'flex-start', '&:last-child': { pb: { xs: 1.25, sm: 1.75 } } }}>
        {icon && <Box sx={{ width: { xs: 34, sm: 44 }, height: { xs: 34, sm: 44 }, borderRadius: 2.5, display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: t.bg, color: t.fg, '& svg': { fontSize: { xs: 20, sm: 25 } } }}>{icon}</Box>}
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary', lineHeight: 1.3 }}>{label}</Typography>
          <Typography sx={{ fontSize: { xs: 21, sm: 24 }, fontWeight: 700, lineHeight: 1.25, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{withUnit(value)}</Typography>
          {hint && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.3, mt: 0.25 }}>{hint}</Typography>}
        </Box>
      </CardContent>
    </Card>
  );
}

/** "964.52 ha" -> big number, smaller unit, so wide values fit a tile. */
function withUnit(v: React.ReactNode): React.ReactNode {
  const m = typeof v === 'string' ? v.match(/^([-\d.,]+)\s+(\S.*)$/) : null;
  return m ? <>{m[1]}<Box component="span" sx={{ fontSize: '0.62em', fontWeight: 600, ml: 0.5, color: 'text.secondary' }}>{m[2]}</Box></> : v;
}

const TONES = {
  green: { bg: '#E3F3E1', fg: '#25883A' }, blue: { bg: '#E3F0FB', fg: '#1E6FB8' }, teal: { bg: '#DFF3F0', fg: '#14806F' },
  amber: { bg: '#FFF3DC', fg: '#B9770E' }, purple: { bg: '#EFE7F8', fg: '#7B3FB2' }, red: { bg: '#FDE8E6', fg: '#C0392B' },
};

export interface Col<T> { key: string; label: string; render?: (row: T) => React.ReactNode; align?: 'right' | 'left' }

/** Numbers, dates and times stay on one line; text columns and action buttons may wrap. */
const keepTogether = (c: Col<any>) => !c.key.startsWith('_') && (c.align === 'right' || /(date|_at|_on|time)$/.test(c.key));

export function DataTable<T extends Record<string, any>>({ rows, cols, empty = 'No records yet.', onRowClick }: {
  rows: T[]; cols: Col<T>[]; empty?: string; onRowClick?: (r: T) => void;
}) {
  return (
    <TableContainer>
      <Table size="small">
        <TableHead><TableRow>{cols.map((c) => <TableCell key={c.key} align={c.align} sx={{ fontWeight: 600, whiteSpace: keepTogether(c) ? 'nowrap' : undefined }}>{c.label}</TableCell>)}</TableRow></TableHead>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={cols.length}><Typography variant="body2" color="text.secondary">{empty}</Typography></TableCell></TableRow>}
          {rows.map((r, i) => (
            <TableRow key={r.id || i} hover={!!onRowClick} onClick={onRowClick ? () => onRowClick(r) : undefined} sx={{ cursor: onRowClick ? 'pointer' : undefined }}>
              {cols.map((c) => <TableCell key={c.key} align={c.align} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: keepTogether(c) ? 'nowrap' : undefined }}>{c.render ? c.render(r) : r[c.key] == null ? '–' : (c.key === 'status' || c.key === 'approval_status') ? <StatusChip status={String(r[c.key])} /> : String(r[c.key])}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** Numeric text field bound to a key of a form object. */
export function NumField<F extends Record<string, any>>({ form, set, k, label, unit, min, step }: {
  form: F; set: (f: F) => void; k: keyof F & string; label: string; unit?: string; min?: number; step?: number;
}) {
  return (
    <TextField size="small" type="number" label={unit ? `${label} (${unit})` : label} value={form[k] ?? ''}
      inputProps={{ min, step: step || 'any' }}
      onChange={(e) => set({ ...form, [k]: e.target.value === '' ? undefined : Number(e.target.value) })} />
  );
}

export function KeyValues({ data }: { data: Record<string, any> }) {
  return (
    <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 2, rowGap: 0.5, m: 0 }}>
      {Object.entries(data).filter(([, v]) => v !== undefined && (typeof v !== 'object' || v === null)).map(([k, v]) => (
        <React.Fragment key={k}>
          <Typography component="dt" variant="body2" color="text.secondary">{k.replace(/_/g, ' ')}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{v === null ? '–' : typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 3 }) : String(v)}</Typography>
        </React.Fragment>
      ))}
    </Box>
  );
}

const STATUS_TONE: Record<string, [string, string]> = {
  green: ['#E3F3E1', '#1E7A33'], amber: ['#FFF3DC', '#8F6205'], blue: ['#E3F0FB', '#1E5F9E'], teal: ['#DFF3F0', '#13705F'], grey: ['#EEF0EE', '#5F6B62'], red: ['#FDE8E6', '#B03A2E'],
};
const STATUS_OF: Record<string, keyof typeof STATUS_TONE> = {
  active: 'green', approved: 'green', planted: 'green', done: 'green', published: 'green', growing: 'green', running: 'green', deployed: 'green',
  planned: 'amber', draft: 'amber', pending: 'amber', in_review: 'blue', in_progress: 'blue', prepared: 'blue', fallow: 'grey',
  harvested: 'teal', completed: 'teal', inactive: 'grey', cancelled: 'grey', archived: 'grey', removed: 'grey', rejected: 'red', failed: 'red', missing: 'red',
};
/** Coloured status pill, e.g. active (green), planned (amber), cancelled (grey). */
export function StatusChip({ status }: { status: string | null | undefined }) {
  if (!status) return <>–</>;
  const [bg, fg] = STATUS_TONE[STATUS_OF[status] || 'grey'];
  return <Box component="span" sx={{ display: 'inline-block', px: 1.25, py: 0.3, borderRadius: 1.5, bgcolor: bg, color: fg, fontWeight: 700, fontSize: 12, whiteSpace: 'nowrap', textTransform: 'capitalize' }}>{status.replace(/_/g, ' ')}</Box>;
}
