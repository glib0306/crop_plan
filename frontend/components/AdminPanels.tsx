/** Administration panels: roles & permissions, sessions, organisations, backups, user editing (SRS 3, FR-001, SRS 12). */
import { Alert, Box, Button, Card, CardContent, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Switch, TextField, Typography } from '@mui/material';
import React, { useEffect, useMemo, useState } from 'react';
import { api, errorText, fmt } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable, ErrorNote, KeyValues } from './ui';

type SetErr = (e: string | null) => void;

// ---------------------------------------------------------------- roles & permissions
export function RolesPanel() {
  const { can, permissions } = useAuth();
  const [roles, setRoles] = useState<any[]>([]);
  const [catalogue, setCatalogue] = useState<any[]>([]);
  const [edit, setEdit] = useState<any>(null); // { id?, code, name, description, permissions: Set }
  const [error, setError] = useState<string | null>(null);
  const manage = can('users.manage_users');
  const isSuper = permissions.has('*');

  const load = () => api('/users/roles').then(setRoles).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); api('/users/permissions').then(setCatalogue).catch(() => undefined); }, []);

  const modules = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const p of catalogue) { if (!m.has(p.module)) m.set(p.module, []); m.get(p.module)!.push(p); }
    return Array.from(m.entries());
  }, [catalogue]);
  const actions = useMemo(() => Array.from(new Set(catalogue.map((p) => p.action))), [catalogue]);

  const open = (r?: any) => setEdit(r ? { id: r.id, code: r.code, name: r.name, description: r.description || '', is_system: !!Number(r.is_system) || r.organization_id == null, perms: new Set(r.permissions) }
    : { code: '', name: '', description: '', perms: new Set<string>() });
  const readOnly = !!edit && (!manage || (edit.is_system && !isSuper));
  const toggle = (code: string) => { const s = new Set(edit.perms); if (s.has(code)) s.delete(code); else s.add(code); setEdit({ ...edit, perms: s }); };
  const save = async () => {
    setError(null);
    const body = { code: edit.code, name: edit.name, description: edit.description || null, permissions: Array.from(edit.perms) };
    try {
      if (edit.id) await api(`/users/roles/${edit.id}`, { method: 'PUT', body }); else await api('/users/roles', { body });
      setEdit(null); load();
    } catch (e) { setError(errorText(e)); }
  };
  const del = async (r: any) => {
    if (!window.confirm(`Delete role "${r.name}"?`)) return;
    try { await api(`/users/roles/${r.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <Card variant="outlined"><CardContent>
      <ErrorNote error={error} />
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
          System roles come with CLIS and only a super administrator can change them. Organisation roles are yours to define. You can only grant permissions you hold yourself.
        </Typography>
        {manage && <Button variant="contained" onClick={() => open()}>New role</Button>}
      </Box>
      <DataTable rows={roles} onRowClick={(r) => open(r)} cols={[{ key: 'name', label: 'Role', render: (r) => <b>{r.name}</b> }, { key: 'code', label: 'Code' },
        { key: 'kind', label: 'Type', render: (r) => (r.organization_id == null ? <Chip size="small" label="system" /> : <Chip size="small" color="primary" variant="outlined" label="organisation" />) },
        { key: 'permissions', label: 'Permissions', align: 'right', render: (r) => r.permissions.length }, { key: 'user_count', label: 'Users', align: 'right' },
        { key: '_d', label: '', align: 'right', render: (r) => manage && r.organization_id != null && !Number(r.user_count)
          ? <Button size="small" color="error" onClick={(e) => { e.stopPropagation(); del(r); }}>Delete</Button> : null }]} />
      <Dialog open={!!edit} onClose={() => setEdit(null)} maxWidth="lg" fullWidth>
        {edit && <>
          <DialogTitle>{edit.id ? `${readOnly ? 'Role' : 'Edit role'}: ${edit.name}` : 'New organisation role'}</DialogTitle>
          <DialogContent sx={{ pt: '8px !important' }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: '200px 1fr 2fr', gap: 1, mb: 2 }}>
              <TextField size="small" label="Code" value={edit.code} disabled={!!edit.id} helperText="lower case, e.g. field_supervisor" onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
              <TextField size="small" label="Name" value={edit.name} disabled={readOnly} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
              <TextField size="small" label="Description" value={edit.description} disabled={readOnly} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Box>
            {readOnly && <Alert severity="info" sx={{ mb: 1 }}>{manage ? 'System roles are read-only for organisation administrators. Create an organisation role to customise.' : 'You can view roles but not change them.'}</Alert>}
            <Box sx={{ overflowX: 'auto' }}>
              <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr><th style={{ textAlign: 'left', padding: 4 }}>Module</th>{actions.map((a) => <th key={a} style={{ padding: 4, fontWeight: 500 }}>{a.replace(/_/g, ' ')}</th>)}</tr></thead>
                <tbody>{modules.map(([mod, ps]) => (
                  <tr key={mod} style={{ borderTop: '1px solid #eee' }}>
                    <td style={{ padding: 4, fontWeight: 500 }}>{mod}</td>
                    {actions.map((a) => {
                      const p = ps.find((x) => x.action === a);
                      if (!p) return <td key={a} />;
                      const held = permissions.has('*') || permissions.has(p.code);
                      return <td key={a} style={{ textAlign: 'center' }}>
                        <Checkbox size="small" sx={{ p: 0.25 }} checked={edit.perms.has(p.code)} title={held ? p.code : `${p.code} (you do not hold this permission)`}
                          disabled={readOnly || (!held && !edit.perms.has(p.code))} onChange={() => toggle(p.code)} />
                      </td>;
                    })}
                  </tr>))}</tbody>
              </table>
            </Box>
          </DialogContent>
          <DialogActions>
            <Typography variant="caption" sx={{ flexGrow: 1, pl: 2 }}>{edit.perms.size} permission(s) selected</Typography>
            <Button onClick={() => setEdit(null)}>{readOnly ? 'Close' : 'Cancel'}</Button>
            {!readOnly && <Button variant="contained" onClick={save} disabled={!edit.code || !edit.name}>Save</Button>}
          </DialogActions>
        </>}
      </Dialog>
    </CardContent></Card>
  );
}

// ---------------------------------------------------------------- user edit / roles / password reset
export function UserDialog({ user, roles, onClose, onSaved }: { user: any; roles: any[]; onClose: () => void; onSaved: () => void }) {
  const { user: me } = useAuth();
  const [form, setForm] = useState<any>({});
  const [userRoles, setUserRoles] = useState<string[]>([]);
  const [newPw, setNewPw] = useState('');
  const [branches, setBranches] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!user) return;
    setForm({ full_name: user.full_name, email: user.email || '', user_category: user.user_category, branch_id: user.branch_id || '' });
    setUserRoles(user.roles ? String(user.roles).split(',') : []);
    setNewPw(''); setMsg(null); setError(null);
    api('/branches?limit=500').then(setBranches).catch(() => undefined);
  }, [user]);
  if (!user) return null;
  const self = me && me.id === user.id;
  const run = async (fn: () => Promise<any>, ok: string) => {
    setError(null); setMsg(null);
    try { await fn(); setMsg(ok); onSaved(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>User {user.username}</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 1.5, pt: '8px !important' }}>
        <ErrorNote error={error} />
        {msg && <Alert severity="success">{msg}</Alert>}
        <Typography variant="subtitle2">Details</Typography>
        <TextField size="small" label="Full name" value={form.full_name || ''} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        <TextField size="small" label="Email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <TextField size="small" label="Category" value={form.user_category || ''} onChange={(e) => setForm({ ...form, user_category: e.target.value })} />
        <TextField select size="small" label="Branch" value={form.branch_id || ''} onChange={(e) => setForm({ ...form, branch_id: e.target.value })}>
          <MenuItem value="">(none)</MenuItem>{branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}</TextField>
        <Box><Button variant="outlined" onClick={() => run(() => api(`/users/${user.id}`, { method: 'PUT', body: { ...form, email: form.email || null, branch_id: form.branch_id || null } }), 'Details saved.')}>Save details</Button></Box>

        <Typography variant="subtitle2" sx={{ mt: 1 }}>Roles</Typography>
        {self ? <Typography variant="body2" color="text.secondary">You cannot change your own roles.</Typography> : <>
          <TextField select size="small" label="Roles" SelectProps={{ multiple: true }} value={userRoles} onChange={(e) => setUserRoles(e.target.value as any)}>
            {roles.filter((r) => r.code !== 'super_admin').map((r) => <MenuItem key={r.code} value={r.code}>{r.name}{r.organization_id != null ? ' (organisation)' : ''}</MenuItem>)}</TextField>
          <Box><Button variant="outlined" onClick={() => run(() => api(`/users/${user.id}/roles`, { method: 'PUT', body: { roles: userRoles } }), 'Roles saved. They apply on the user\'s next request.')}>Save roles</Button></Box>
        </>}

        {!self && <>
          <Typography variant="subtitle2" sx={{ mt: 1 }}>Reset password</Typography>
          <Typography variant="body2" color="text.secondary">Sets a temporary password, signs the user out everywhere, and makes them choose a new password at next sign-in.</Typography>
          <TextField size="small" type="password" label="Temporary password" autoComplete="new-password" helperText="At least 10 characters, with letters and digits" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          <Box><Button variant="outlined" color="warning" disabled={!newPw} onClick={() => run(() => api(`/users/${user.id}/reset-password`, { body: { new_password: newPw } }).then(() => setNewPw('')), 'Password reset. Give the temporary password to the user in person.')}>Reset password</Button></Box>
        </>}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------- sessions
export function SessionsPanel() {
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = () => api('/users/sessions').then(setRows).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, []);
  const revoke = async (s: any) => {
    if (!window.confirm(`Sign out ${s.username} on ${s.ip_address || 'this device'}?`)) return;
    try { await api(`/users/sessions/${s.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <Card variant="outlined"><CardContent sx={{ pb: 0 }}><ErrorNote error={error} />
      <Typography variant="body2" color="text.secondary">Active sessions in the organisation. Signing a session out takes effect on its next request.</Typography></CardContent>
      <DataTable rows={rows} empty="No active sessions." cols={[{ key: 'username', label: 'User' }, { key: 'full_name', label: 'Name' }, { key: 'created_at', label: 'Signed in (UTC)' },
        { key: 'expires_at', label: 'Expires (UTC)' }, { key: 'ip_address', label: 'IP' }, { key: 'user_agent', label: 'Browser', render: (s) => <span title={s.user_agent}>{String(s.user_agent || '').slice(0, 50)}</span> },
        { key: '_a', label: '', align: 'right', render: (s) => <Button size="small" color="warning" onClick={() => revoke(s)}>Sign out</Button> }]} />
    </Card>
  );
}

// ---------------------------------------------------------------- organisations
const ORG_FIELDS: [string, string][] = [['code', 'Code'], ['name', 'Name'], ['legal_name', 'Legal name'], ['country', 'Country'], ['address', 'Address'],
  ['phone', 'Phone'], ['email', 'Email'], ['default_language', 'Default language'], ['timezone', 'Time zone']];

export function OrganisationsPanel({ setError }: { setError: SetErr }) {
  const { can, permissions, user } = useAuth();
  const isSuper = permissions.has('*');
  const [orgs, setOrgs] = useState<any[]>([]);
  const [sel, setSel] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => api('/organizations?limit=500').then((r) => {
    setOrgs(r);
    if (!sel && r.length) pick(isSuper ? r[0].id : (user && user.organization_id) || r[0].id);
  }).catch((e) => setError(errorText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);
  const pick = (id: number) => api(`/organizations/${id}`).then((o) => { setSel(o); setForm(null); setMsg(null); }).catch((e) => setError(errorText(e)));

  const save = async () => {
    setError(null); setMsg(null);
    const body: any = {};
    for (const [k] of ORG_FIELDS) body[k] = form[k] === '' ? null : form[k];
    body.default_unit_system = form.default_unit_system;
    if (isSuper) body.is_active = !!form.is_active;
    if (!body.default_language) body.default_language = 'en';
    try {
      if (form.id) { await api(`/organizations/${form.id}`, { method: 'PUT', body }); await pick(form.id); }
      else { const o = await api('/organizations', { body }); await pick(o.id); }
      setForm(null); setMsg('Saved.'); load();
    } catch (e) { setError(errorText(e)); }
  };
  const editing = form && (form.id ? can('organizations.edit') : isSuper);

  return (
    <Grid container spacing={2}>
      {isSuper && <Grid item xs={12} md={4}>
        <Card variant="outlined"><CardContent sx={{ pb: 0, display: 'flex', alignItems: 'center' }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, flexGrow: 1 }}>Organisations</Typography>
          <Button size="small" variant="contained" onClick={() => setForm({ default_unit_system: 'metric', default_language: 'en', timezone: 'UTC', is_active: true })}>New</Button>
        </CardContent>
          <DataTable rows={orgs} onRowClick={(o) => pick(o.id)} cols={[{ key: 'name', label: 'Name', render: (o) => <b style={{ color: sel && sel.id === o.id ? '#2E7D32' : undefined }}>{o.name}</b> },
            { key: 'code', label: 'Code' }, { key: 'farm_count', label: 'Farms', align: 'right' }, { key: 'is_active', label: 'Active', render: (o) => (Number(o.is_active) ? 'yes' : 'no') }]} />
        </Card>
      </Grid>}
      <Grid item xs={12} md={isSuper ? 8 : 12}>
        {msg && <Alert severity="success" sx={{ mb: 1 }}>{msg}</Alert>}
        {editing ? <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{form.id ? `Edit ${form.name}` : 'New organisation'}</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 1 }}>
            {ORG_FIELDS.map(([k, l]) => <TextField key={k} size="small" label={l} required={k === 'code' || k === 'name'} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />)}
            <TextField select size="small" label="Default units" value={form.default_unit_system || 'metric'} onChange={(e) => setForm({ ...form, default_unit_system: e.target.value })}>
              <MenuItem value="metric">metric</MenuItem><MenuItem value="imperial">imperial</MenuItem></TextField>
            {isSuper && <FormControlLabel control={<Switch checked={!!form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />} label="Active" />}
          </Box>
          <Box sx={{ display: 'flex', gap: 1 }}><Button variant="contained" onClick={save} disabled={!form.code || !form.name}>Save</Button><Button onClick={() => setForm(null)}>Cancel</Button></Box>
        </CardContent></Card>
          : sel && <Card variant="outlined"><CardContent>
            <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 600, flexGrow: 1 }}>{sel.name} <Typography component="span" variant="body2" color="text.secondary">({sel.code})</Typography></Typography>
              {can('organizations.edit') && <Button variant="outlined" onClick={() => setForm({ ...sel, is_active: !!Number(sel.is_active) })}>Edit profile</Button>}
            </Box>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={7}><KeyValues data={{ legal_name: sel.legal_name, country: sel.country, address: sel.address, phone: sel.phone, email: sel.email,
                default_units: sel.default_unit_system, default_language: sel.default_language, timezone: sel.timezone, active: Number(sel.is_active) ? 'yes' : 'no' }} /></Grid>
              <Grid item xs={12} sm={5}>
                <Typography variant="subtitle2">Activity</Typography>
                <KeyValues data={{ farms: sel.stats.farms, users: sel.stats.users, audited_actions_last_30_days: sel.stats.activity_30d, branches: sel.branches.length }} />
                <Typography variant="caption" color="text.secondary">The organisation report on the Reports page has per-branch figures.</Typography>
              </Grid>
            </Grid>
          </CardContent></Card>}
      </Grid>
    </Grid>
  );
}

// ---------------------------------------------------------------- backups
export function BackupsPanel() {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api('/backups').then(setD).catch((e) => setError(errorText(e))); }, []);
  const latest = d && d.backups.length ? d.backups[0] : null;
  const ageDays = latest ? (Date.now() - new Date(latest.modified).getTime()) / 86400000 : null;
  return (
    <Card variant="outlined"><CardContent>
      <ErrorNote error={error} />
      {d && <>
        <Typography variant="body2" color="text.secondary">{d.note}</Typography>
        <Typography variant="body2" sx={{ mb: 1 }}>Folder: <code>{d.directory}</code></Typography>
        {!latest && <Alert severity="warning">No backups found. Schedule scripts/backup.ps1 daily with Windows Task Scheduler.</Alert>}
        {ageDays != null && ageDays > 1.5 && <Alert severity="warning" sx={{ mb: 1 }}>The latest backup is {Math.floor(ageDays)} day(s) old.</Alert>}
        <DataTable rows={d.backups} empty="No backups." cols={[{ key: 'name', label: 'Backup' }, { key: 'modified', label: 'Created', render: (b) => String(b.modified).replace('T', ' ').slice(0, 16) },
          { key: 'bytes', label: 'Size', align: 'right', render: (b) => `${fmt.num(b.bytes / 1048576, 1)} MB` },
          { key: 'encrypted', label: 'Encrypted', render: (b) => (b.encrypted ? 'yes (7-Zip AES)' : 'no') },
          { key: 'check', label: 'Contents', render: (b) => b.encrypted ? 'sealed' : <>{b.has_database ? '' : <Chip size="small" color="error" label="no database dump" />}{b.has_manifest ? '' : <Chip size="small" color="error" label="no checksums" />}{b.has_database && b.has_manifest ? `${b.contents.length} files` : ''}</> }]} />
      </>}
    </CardContent></Card>
  );
}
