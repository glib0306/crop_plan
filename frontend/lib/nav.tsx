/** Navigation: one list for the sidebar and the page headers (icon + breadcrumb). */
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import AgricultureIcon from '@mui/icons-material/Agriculture';
import AssessmentIcon from '@mui/icons-material/Assessment';
import AssignmentIcon from '@mui/icons-material/Assignment';
import CalculateIcon from '@mui/icons-material/Calculate';
import CloudIcon from '@mui/icons-material/Cloud';
import DashboardIcon from '@mui/icons-material/Dashboard';
import EcoIcon from '@mui/icons-material/Spa';
import GrassIcon from '@mui/icons-material/Grass';
import HouseSidingIcon from '@mui/icons-material/HouseSiding';
import LayersIcon from '@mui/icons-material/Layers';
import MapIcon from '@mui/icons-material/Map';
import PaymentsIcon from '@mui/icons-material/Payments';
import PersonIcon from '@mui/icons-material/Person';
import PsychologyIcon from '@mui/icons-material/Psychology';
import ScaleIcon from '@mui/icons-material/Scale';
import ScienceIcon from '@mui/icons-material/Science';
import ShowerIcon from '@mui/icons-material/Shower';
import SyncAltIcon from '@mui/icons-material/SyncAlt';
import TerrainIcon from '@mui/icons-material/Terrain';
import ViewModuleIcon from '@mui/icons-material/ViewModule';
import ViewQuiltIcon from '@mui/icons-material/ViewQuilt';
import React from 'react';

export interface NavItem { href: string; label: string; Icon: React.ElementType; perm: string | string[] | null; section?: string }

export const NAV: NavItem[] = [
  { href: '/', label: 'Dashboard', Icon: DashboardIcon, perm: null },
  { href: '/farms', label: 'Farms & fields', Icon: AgricultureIcon, perm: 'farms.view', section: 'Land' },
  { href: '/land', label: 'Land, terrain & plots', Icon: TerrainIcon, perm: 'land.view', section: 'Land' },
  { href: '/gis', label: 'GIS map layers', Icon: MapIcon, perm: 'gis.view', section: 'Land' },
  { href: '/layouts', label: '2D / 3D layouts', Icon: ViewQuiltIcon, perm: 'layouts.view', section: 'Land' },
  { href: '/crops', label: 'Crop master data', Icon: GrassIcon, perm: 'crops.view', section: 'Crops' },
  { href: '/allocations', label: 'Crop allocation', Icon: ViewModuleIcon, perm: 'allocations.view', section: 'Crops' },
  { href: '/planning', label: 'Rotation & intercrop', Icon: SyncAltIcon, perm: 'rotation.view', section: 'Crops' },
  { href: '/calculators', label: 'Calculators', Icon: CalculateIcon, perm: 'allocations.view', section: 'Crops' },
  { href: '/facilities', label: 'Greenhouse & orchards', Icon: HouseSidingIcon, perm: 'greenhouses.view', section: 'Systems' },
  { href: '/irrigation', label: 'Irrigation design', Icon: ShowerIcon, perm: 'irrigation.view', section: 'Systems' },
  { href: '/soil', label: 'Soil', Icon: ScienceIcon, perm: 'soil.view', section: 'Systems' },
  { href: '/nutrients', label: 'Fertiliser & nutrients', Icon: EcoIcon, perm: 'nutrients.view', section: 'Systems' },
  { href: '/climate', label: 'Climate', Icon: CloudIcon, perm: 'climate.view', section: 'Systems' },
  { href: '/operations', label: 'Operations', Icon: AssignmentIcon, perm: 'operations.view', section: 'Production' },
  { href: '/harvest', label: 'Harvest & yield', Icon: ScaleIcon, perm: 'harvest.view', section: 'Production' },
  { href: '/economics', label: 'Economics & costing', Icon: PaymentsIcon, perm: 'economics.view', section: 'Production' },
  { href: '/ai', label: 'AI intelligence', Icon: PsychologyIcon, perm: 'ai.view', section: 'Insight' },
  { href: '/reports', label: 'Reports & analytics', Icon: AssessmentIcon, perm: 'reports.view', section: 'Insight' },
  { href: '/admin', label: 'Administration', Icon: AdminPanelSettingsIcon, perm: ['audit.view', 'users.view', 'organizations.view', 'settings.manage_settings'], section: 'Insight' },
];

const EXTRA: NavItem[] = [{ href: '/profile', label: 'My profile', Icon: PersonIcon, perm: null }];

/** The navigation entry a page belongs to (longest matching prefix), for its header icon and breadcrumb. */
export function navFor(pathname: string): NavItem {
  const all = [...NAV, ...EXTRA];
  return all.filter((n) => (n.href === '/' ? pathname === '/' : pathname === n.href || pathname.startsWith(n.href + '/')))
    .sort((a, b) => b.href.length - a.href.length)[0] || { href: pathname, label: '', Icon: LayersIcon, perm: null };
}
