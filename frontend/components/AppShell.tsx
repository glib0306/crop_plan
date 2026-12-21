import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DnsIcon from '@mui/icons-material/Dns';
import ErrorIcon from '@mui/icons-material/Error';
import HomeWorkIcon from '@mui/icons-material/HomeWork';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import LogoutIcon from '@mui/icons-material/Logout';
import MemoryIcon from '@mui/icons-material/Memory';
import MenuIcon from '@mui/icons-material/Menu';
import NotificationsIcon from '@mui/icons-material/Notifications';
import PersonIcon from '@mui/icons-material/Person';
import SaveIcon from '@mui/icons-material/Save';
import StorageIcon from '@mui/icons-material/Storage';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import {
  AppBar, Avatar, Badge, Box, CircularProgress, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText,
  Menu, MenuItem, Select, ToggleButton, ToggleButtonGroup, Toolbar, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import Link from 'next/link';
import { useRouter } from 'next/router';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { NAV } from '../lib/nav';
import { ShellProvider, useShell } from '../lib/shell';
import { brand } from '../lib/theme';

const WIDTH = 248;
const BAR = 60;
const STATUS = 34;

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 29V15" stroke="#7BD88F" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M16 17C9.5 17 5 12.8 5 5.5c6.8 0 11 4.2 11 11.5z" fill="#4CC26A" />
      <path d="M16 21c5.6 0 10-3.5 10-10-5.8 0-10 3.6-10 10z" fill="#8BE09D" />
    </svg>
  );
}

const roleLabel = (u: any) => (u.is_super_admin ? 'Super admin'
  : u.roles && u.roles.length ? String(u.roles[0]).replace(/_/g, ' ').replace(/^./, (c: string) => c.toUpperCase()) : 'User');
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';

function Pill({ icon, children, tone = 'ok', title }: { icon: React.ReactNode; children: React.ReactNode; tone?: 'ok' | 'bad' | 'plain'; title?: string }) {
  const bg = tone === 'ok' ? 'rgba(76,194,106,0.28)' : tone === 'bad' ? 'rgba(229,57,53,0.85)' : 'rgba(255,255,255,0.14)';
  return (
    <Tooltip title={title || ''}>
      <Box sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'center', gap: 0.75, px: 1.5, py: 0.6, borderRadius: 99, bgcolor: bg, border: '1px solid rgba(255,255,255,0.22)', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', '& svg': { fontSize: 17 } }}>
        {icon}{children}
      </Box>
    </Tooltip>
  );
}

function TopBar({ wide, onMenu }: { wide: boolean; onMenu: () => void }) {
  const { user, logout, units, setUnits } = useAuth();
  const { reachable, status, pendingAi, farms, farmId, setFarmId } = useShell();
  const router = useRouter();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!user) return null;
  return (
    <AppBar position="fixed" elevation={0} sx={{ zIndex: (t) => t.zIndex.drawer + 1, background: brand.bar, height: BAR, justifyContent: 'center', borderBottom: '1px solid rgba(0,0,0,0.25)' }}>
      <Toolbar sx={{ gap: 1.5, minHeight: `${BAR}px !important` }}>
        {!wide && <IconButton color="inherit" edge="start" onClick={onMenu} aria-label="menu"><MenuIcon /></IconButton>}
        <Link href="/" passHref>
          <Box component="a" sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'inherit', textDecoration: 'none' }}>
            <Logo />
            <Typography sx={{ fontWeight: 800, fontSize: 24, letterSpacing: '0.02em' }}>CLIS</Typography>
          </Box>
        </Link>
        <Box sx={{ display: { xs: 'none', lg: 'flex' }, alignItems: 'center', gap: 1.5 }}>
          <Divider orientation="vertical" flexItem sx={{ borderColor: 'rgba(255,255,255,0.35)', my: 1.5 }} />
          <Typography sx={{ fontWeight: 600, fontSize: 17, whiteSpace: 'nowrap' }}>Crop Layout Intelligence System</Typography>
        </Box>
        <Box sx={{ flexGrow: 1 }} />
        {farms.length > 0 && (
          <Box sx={{ display: { xs: 'none', sm: 'flex' }, alignItems: 'center', gap: 1 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 600, opacity: 0.9 }}>Farm:</Typography>
            <Select size="small" value={farmId || ''} onChange={(e) => setFarmId(Number(e.target.value))} aria-label="Farm shown on the dashboard"
              renderValue={(v) => { const f = farms.find((x) => x.id === v); return <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><HomeWorkIcon sx={{ fontSize: 18, color: 'primary.dark' }} />{f ? f.name : ''}</Box>; }}
              sx={{ minWidth: 200, maxWidth: 260, bgcolor: '#fff', borderRadius: 2, fontSize: 13, '& .MuiSelect-select': { py: 0.75 } }}>
              {farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name} <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{f.code}</Typography></MenuItem>)}
            </Select>
          </Box>
        )}
        <Pill tone={reachable ? 'ok' : 'bad'} icon={<DnsIcon />} title={reachable ? `CLIS server answered${status ? ' at ' + new Date(status.checked_at).toLocaleTimeString() : ''}` : 'The CLIS server is not answering'}>
          Local server: {reachable ? 'Online' : 'Unreachable'}
        </Pill>
        <Pill tone="plain" icon={<WifiOffIcon />} title="CLIS runs on this network only and uses no internet services">Offline mode</Pill>
        {pendingAi != null && (
          <Tooltip title={`${pendingAi} AI result${pendingAi === 1 ? '' : 's'} waiting for review`}>
            <IconButton color="inherit" onClick={() => router.push('/ai')} aria-label="AI results to review">
              <Badge badgeContent={pendingAi} color="warning" max={99}><NotificationsIcon /></Badge>
            </IconButton>
          </Tooltip>
        )}
        <Box component="button" aria-label="Account menu" onClick={(e: React.MouseEvent<HTMLElement>) => setAnchor(e.currentTarget)}
          sx={{ display: 'flex', alignItems: 'center', gap: 1, border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', p: 0.5, borderRadius: 2, '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' } }}>
          <Avatar sx={{ width: 34, height: 34, bgcolor: '#E8F5E9', color: brand.forest, fontSize: 14, fontWeight: 700 }}>{initials(user.full_name || user.username)}</Avatar>
          <Box sx={{ textAlign: 'left', display: { xs: 'none', md: 'block' }, lineHeight: 1.15 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{user.full_name || user.username}</Typography>
            <Typography sx={{ fontSize: 11.5, opacity: 0.85 }}>{roleLabel(user)}{user.organization_name ? ` · ${user.organization_name}` : ''}</Typography>
          </Box>
          <KeyboardArrowDownIcon fontSize="small" />
        </Box>
        <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
          <MenuItem onClick={() => { setAnchor(null); router.push('/profile'); }}><ListItemIcon><PersonIcon fontSize="small" /></ListItemIcon>My profile</MenuItem>
          <Box sx={{ px: 2, py: 1 }}>
            <Typography variant="caption" color="text.secondary">Units</Typography>
            <ToggleButtonGroup size="small" exclusive fullWidth value={units} onChange={(_, v) => v && setUnits(v)} sx={{ mt: 0.5 }}>
              <ToggleButton value="metric">Metric</ToggleButton>
              <ToggleButton value="imperial">Imperial</ToggleButton>
            </ToggleButtonGroup>
          </Box>
          <Divider />
          <MenuItem onClick={() => { setAnchor(null); logout(); }}><ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>Sign out</MenuItem>
        </Menu>
      </Toolbar>
    </AppBar>
  );
}

function StatusBar({ wide }: { wide: boolean }) {
  const { status, reachable } = useShell();
  const ok = (s?: string) => s === 'connected' || s === 'running' || s === 'online';
  // on a phone the bar keeps only short labels (DB, AI, Backup) so it fits without scrolling
  const Long = ({ children }: { children: React.ReactNode }) => <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>{children}</Box>;
  const Short = ({ children }: { children: React.ReactNode }) => <Box component="span" sx={{ display: { xs: 'inline', md: 'none' } }}>{children}</Box>;
  const Item = ({ icon, children, wideOnly }: { icon: React.ReactNode; children: React.ReactNode; wideOnly?: boolean }) => (
    <Box sx={{ display: wideOnly ? { xs: 'none', md: 'flex' } : 'flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap', '& svg': { fontSize: 16, color: 'primary.dark' } }}>{icon}{children}</Box>
  );
  const State = ({ s, label }: { s?: string; label: string }) => (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontWeight: 700, color: ok(s) ? 'success.main' : 'error.main', '& svg': { fontSize: 15, color: 'inherit' } }}>
      {ok(s) ? <CheckCircleIcon /> : <ErrorIcon />}{label}
    </Box>
  );
  const db = status ? status.database : undefined;
  const ai = status ? status.ai : undefined;
  return (
    <Box className="no-print" component="footer" sx={{ position: 'fixed', bottom: 0, right: 0, left: wide ? WIDTH : 0, height: STATUS, zIndex: 1050, bgcolor: '#fff', borderTop: `1px solid ${brand.line}`,
      display: 'flex', alignItems: 'center', gap: { xs: 1.5, md: 2.5 }, px: { xs: 1.5, md: 2.5 }, fontSize: 12.5, color: 'text.secondary', overflowX: 'auto' }}>
      <Item icon={<StorageIcon />}><Long>Local database{db && db.version ? `: ${db.version}` : ''} · </Long><Short>DB </Short>{db ? <State s={db.status} label={db.status === 'connected' ? 'Connected' : 'Unavailable'} /> : reachable ? '…' : <State s="x" label="Unknown" />}</Item>
      <Item icon={<MemoryIcon />}><Long>AI engine{ai && ai.python ? ` (Python ${ai.python}, CPU)` : ''} · </Long><Short>AI </Short>{ai ? <State s={ai.status} label={ai.status === 'running' ? 'Running' : ai.status === 'degraded' ? 'Degraded' : 'Unavailable'} /> : '…'}</Item>
      <Item icon={<SaveIcon />}><Long>Last backup: </Long><Short>Backup: </Short>{status ? (status.last_backup || 'none yet') : '…'}</Item>
      <Box sx={{ flexGrow: 1, display: { xs: 'none', md: 'block' } }} />
      <Item icon={<DnsIcon />} wideOnly>CLIS{status && status.api.version ? ` v${status.api.version}` : ''} · local / offline</Item>
    </Box>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { user, loading, can } = useAuth();
  const router = useRouter();
  const wide = useMediaQuery('(min-width:1000px)');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace('/login?next=' + encodeURIComponent(router.asPath));
  }, [loading, user, router]);

  if (loading || !user) return <Box sx={{ display: 'grid', placeItems: 'center', height: '100vh' }}><CircularProgress /></Box>;

  const nav = (
    <List dense sx={{ px: 1, py: 1.5 }}>
      {NAV.filter((n) => !n.perm || (Array.isArray(n.perm) ? n.perm.some((p) => can(p)) : can(n.perm))).map((n) => {
        const active = n.href === '/' ? router.pathname === '/' : router.pathname.startsWith(n.href);
        return (
          <Link key={n.href} href={n.href} passHref>
            <ListItemButton component="a" selected={active} onClick={() => setOpen(false)}
              sx={{ borderRadius: 2, mb: 0.25, py: 0.7, color: 'rgba(255,255,255,0.92)', '& .MuiListItemIcon-root': { color: 'rgba(255,255,255,0.88)', minWidth: 36 },
                '&:hover': { bgcolor: 'rgba(255,255,255,0.08)' },
                '&.Mui-selected, &.Mui-selected:hover': { bgcolor: brand.leaf, color: '#fff', boxShadow: '0 2px 8px rgba(0,0,0,0.25)', '& .MuiListItemIcon-root': { color: '#fff' } } }}>
              <ListItemIcon><n.Icon fontSize="small" /></ListItemIcon>
              <ListItemText primary={n.label} primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 500, noWrap: true }} />
            </ListItemButton>
          </Link>
        );
      })}
    </List>
  );

  return (
    <Box className="clis-shell" sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      <TopBar wide={wide} onMenu={() => setOpen(!open)} />
      <Drawer variant={wide ? 'permanent' : 'temporary'} open={wide || open} onClose={() => setOpen(false)}
        sx={{ width: WIDTH, flexShrink: 0, '& .MuiDrawer-paper': { width: WIDTH, boxSizing: 'border-box', border: 0,
          background: `linear-gradient(180deg, ${brand.forest} 0%, ${brand.forestDeep} 100%)`, color: '#fff' } }}>
        <Box sx={{ height: BAR, flexShrink: 0 }} />
        {nav}
        <Box sx={{ flexGrow: 1 }} />
        <Typography variant="caption" sx={{ px: 2.5, pb: `${STATUS + 12}px`, color: 'rgba(255,255,255,0.6)' }}>Offline · local deployment</Typography>
      </Drawer>
      <Box component="main" sx={{ flexGrow: 1, px: { xs: 1.5, md: 3 }, pt: 2.5, pb: `${STATUS + 24}px`, minWidth: 0 }}>
        <Box className="no-print" sx={{ height: BAR }} />
        {children}
      </Box>
      <StatusBar wide={wide} />
    </Box>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  return <ShellProvider><Shell>{children}</Shell></ShellProvider>;
}
