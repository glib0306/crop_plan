import { Alert, Button, Card, CardContent, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Switch, Tab, Tabs, TextField, Typography } from '@mui/material';
import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { BackupsPanel, OrganisationsPanel, RolesPanel, SessionsPanel, UserDialog } from '../components/AdminPanels';
import { RecordManager } from '../components/records';
import { DataTable, ErrorNote, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

const CATEGORIES = ['org_admin', 'farm_manager', 'agri_engineer', 'agronomist', 'gis_specialist', 'greenhouse_manager', 'irrigation_engineer', 'researcher', 'farmer', 'operator', 'auditor'];
const LOG_FILTERS: Record<string, { label: string; query: string }> = {
  all: { label: 'All activity', query: '' },
  logins: { label: 'Login history', query: '&actions=login,logout,change_password,reset_password,revoke_session' },
  failures: { label: 'Failed actions', query: '&outcome=failure' },
  exports: { label: 'Imports and exports', query: '&actions=export,import' },
  approvals: { label: 'Approvals and reviews', query: '&actions=approve,review_approved,review_rejected,status_approved,status_published,status_in_review,deploy' },
};

type TabKey = 'audit' | 'users' | 'roles' | 'sessions' | 'orgs' | 'branches' | 'backups';

export default function Admin() {
  const { can } = useAuth();
  const tabs: [TabKey, string, boolean][] = [
    ['audit', 'Audit log', can('audit.view')], ['users', 'Users', can('users.view')], ['roles', 'Roles & permissions', can('users.view')],
    ['sessions', 'Sessions', can('users.manage_users')], ['orgs', 'Organisation', can('organizations.view')],
    ['branches', 'Branches', can('organizations.view')], ['backups', 'Backups', can('settings.manage_settings')],
  ];
  const allowed = tabs.filter((t) => t[2]);
  const [tab, setTab] = useState<TabKey>('audit');
  useEffect(() => { if (allowed.length && !allowed.some((t) => t[0] === tab)) setTab(allowed[0][0]); }, [allowed, tab]);

  const [logs, setLogs] = useState<any[]>([]);
  const [logFilter, setLogFilter] = useState('all');
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editUser, setEditUser] = useState<any>(null);
  const [form, setForm] = useState<any>({ user_category: 'farmer', roles: ['farmer'] });

  const loadUsers = () => api('/users').then(setUsers).catch((e) => setError(errorText(e)));
  useEffect(() => {
    setError(null);
    if (tab === 'audit' && can('audit.view')) api(`/audit-logs?limit=200${LOG_FILTERS[logFilter].query}`).then(setLogs).catch((e) => setError(errorText(e)));
    if (tab === 'users') { loadUsers(); api('/users/roles').then(setRoles).catch(() => undefined); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, logFilter]);

  const createUser = async () => {
    try { await api('/users', { body: form }); setOpen(false); setForm({ user_category: 'farmer', roles: ['farmer'] }); loadUsers(); } catch (e) { setError(errorText(e)); }
  };
  const toggle = async (u: any) => {
    try { await api(`/users/${u.id}/active`, { method: 'PUT', body: { is_active: !Number(u.is_active) } }); loadUsers(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="Administration" subtitle="Audit history (FR-035), users, roles and sessions (SRS 3), organisation and branches (FR-001), backups (SRS 12)." />
      {can('reports.view') && <Alert severity="info" sx={{ mb: 2 }}>Reports have moved to their own page: <Link href="/reports">Reports</Link>.</Alert>}
      <Tabs value={allowed.some((t) => t[0] === tab) ? tab : false} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable">
        {allowed.map(([k, l]) => <Tab key={k} value={k} label={l} />)}
      </Tabs>
      <ErrorNote error={error} />
      {!allowed.length && <Typography color="text.secondary">You do not have access to any administration functions.</Typography>}

      {tab === 'audit' && can('audit.view') && <Card variant="outlined">
        <CardContent sx={{ pb: 0 }}>
          <TextField select size="small" label="Show" value={logFilter} onChange={(e) => setLogFilter(e.target.value)} sx={{ minWidth: 220 }}>
            {Object.entries(LOG_FILTERS).map(([k, f]) => <MenuItem key={k} value={k}>{f.label}</MenuItem>)}</TextField>
        </CardContent>
        <DataTable rows={logs} empty="No matching events." cols={[{ key: 'created_at', label: 'Time (UTC)' }, { key: 'username', label: 'User' }, { key: 'action', label: 'Action' },
          { key: 'entity_type', label: 'Entity' }, { key: 'entity_id', label: 'ID' }, { key: 'outcome', label: 'Outcome', render: (l) => l.outcome === 'failure' ? <b style={{ color: '#C62828' }}>failure</b> : l.outcome },
          { key: 'ip_address', label: 'IP' }]} />
      </Card>}

      {tab === 'users' && <Card variant="outlined">
        {can('users.manage_users') && <CardContent sx={{ pb: 0 }}><Button variant="contained" onClick={() => setOpen(true)}>Add user</Button>
          <Typography variant="caption" color="text.secondary" sx={{ ml: 2 }}>Click a user to edit details, roles or reset the password.</Typography></CardContent>}
        <DataTable rows={users} onRowClick={can('users.manage_users') ? (u) => setEditUser(u) : undefined}
          cols={[{ key: 'username', label: 'Username' }, { key: 'full_name', label: 'Name' }, { key: 'user_category', label: 'Category' },
            { key: 'roles', label: 'Roles' }, { key: 'last_login_at', label: 'Last login' },
            { key: 'must_change_password', label: 'Password', render: (u) => (Number(u.must_change_password) ? 'temporary' : '') },
            { key: 'is_active', label: 'Active', render: (u) => <span onClick={(e) => e.stopPropagation()}><Switch size="small" checked={!!Number(u.is_active)} disabled={!can('users.manage_users')} onChange={() => toggle(u)} /></span> }]} />
      </Card>}
      {tab === 'roles' && <RolesPanel />}
      {tab === 'sessions' && <SessionsPanel />}
      {tab === 'orgs' && <OrganisationsPanel setError={setError} />}
      {tab === 'branches' && <RecordManager title="Organisation branches" perm="organizations.create" list="/branches?limit=500" create="/branches"
        remove={(r) => `/branches/${r.id}`} update={(r) => `/branches/${r.id}`}
        fields={[{ k: 'code', label: 'Code', required: true }, { k: 'name', label: 'Name', required: true }, { k: 'address', label: 'Address' }]}
        cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'address', label: 'Address' }, { key: 'is_active', label: 'Active', render: (r) => (Number(r.is_active) ? 'yes' : 'no') }]} />}
      {tab === 'backups' && <BackupsPanel />}

      <UserDialog user={editUser} roles={roles} onClose={() => setEditUser(null)} onSaved={loadUsers} />
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Add user</DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 1.5, pt: '8px !important' }}>
          <TextField size="small" label="Username" value={form.username || ''} onChange={(e) => setForm({ ...form, username: e.target.value })} />
          <TextField size="small" label="Full name" value={form.full_name || ''} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
          <TextField size="small" label="Email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value || undefined })} />
          <TextField size="small" label="Temporary password" type="password" helperText="10+ characters, letters and digits. The user must change it at first sign-in." value={form.password || ''} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <TextField select size="small" label="Category" value={form.user_category} onChange={(e) => setForm({ ...form, user_category: e.target.value })}>
            {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{c.replace(/_/g, ' ')}</MenuItem>)}</TextField>
          <TextField select size="small" label="Roles" SelectProps={{ multiple: true }} value={form.roles} onChange={(e) => setForm({ ...form, roles: e.target.value })}>
            {roles.filter((r) => r.code !== 'super_admin').map((r) => <MenuItem key={r.code} value={r.code}>{r.name}{r.organization_id != null ? ' (organisation)' : ''}</MenuItem>)}</TextField>
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" onClick={createUser}>Create</Button></DialogActions>
      </Dialog>
    </>
  );
}
