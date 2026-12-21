import ArchiveIcon from '@mui/icons-material/Archive';
import EditNoteIcon from '@mui/icons-material/Drafts';
import RateReviewIcon from '@mui/icons-material/RateReview';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import ViewQuiltIcon from '@mui/icons-material/ViewQuilt';
import { Box, Card, Typography } from '@mui/material';
import { useRouter } from 'next/router';
import React, { useEffect, useState } from 'react';
import { DataTable, ErrorNote, PageHeader, Stat, statGrid } from '../../components/ui';
import { api, errorText, fmt } from '../../lib/api';

export default function Layouts() {
  const router = useRouter();
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api('/layouts?limit=200').then(setRows).catch((e) => setError(errorText(e))); }, []);
  return (
    <>
      <PageHeader title="Layouts" subtitle="2D/3D farm layouts. Create a new layout from a farm page." />
      <ErrorNote error={error} />
      <Box sx={statGrid}>
        <Stat label="Layouts" value={fmt.num(rows.length)} hint={rows.length >= 200 ? 'Latest 200 shown' : undefined} icon={<ViewQuiltIcon />} />
        <Stat label="Draft" value={fmt.num(rows.filter((r) => r.status === 'draft').length)} icon={<EditNoteIcon />} tone="amber" />
        <Stat label="In review" value={fmt.num(rows.filter((r) => r.status === 'in_review').length)} icon={<RateReviewIcon />} tone="blue" />
        <Stat label="Approved / published" value={fmt.num(rows.filter((r) => r.status === 'approved' || r.status === 'published').length)} icon={<TaskAltIcon />} />
        <Stat label="Archived" value={fmt.num(rows.filter((r) => r.status === 'archived').length)} icon={<ArchiveIcon />} tone="purple" />
      </Box>
      <Card variant="outlined">
        <DataTable rows={rows} onRowClick={(r) => router.push(`/layouts/${r.id}`)} empty="No layouts yet. Open a farm and choose “New layout”."
          cols={[{ key: 'name', label: 'Name' }, { key: 'farm_name', label: 'Farm' }, { key: 'field_name', label: 'Field' },
            { key: 'status', label: 'Status' }, { key: 'latest_version', label: 'Version', align: 'right' }, { key: 'updated_at', label: 'Updated', render: (r) => r.updated_at || r.created_at }]} />
      </Card>
      <Typography variant="caption" color="text.secondary">Approved layouts are never edited in place: saving a change creates a new draft version.</Typography>
    </>
  );
}
