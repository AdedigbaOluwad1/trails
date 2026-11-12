import type { Permission, Plane } from '~/api/generated/model';
import type { IconKey } from '~/lib/icons';

export interface NavEntry {
  id: string;
  label: string;
  icon: IconKey;
  to: string;
  permission: Permission;
  plane: Plane;
  group: 'work' | 'configure' | 'trust' | 'platform';
}

export const NAV_ENTRIES: readonly NavEntry[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: 'nav.overview',
    to: '/dashboard',
    permission: 'workspace.metrics.view',
    plane: 'workspace',
    group: 'work',
  },
  {
    id: 'cases',
    label: 'Cases',
    icon: 'nav.cases',
    to: '/dashboard/cases',
    permission: 'cases.view_status',
    plane: 'workspace',
    group: 'work',
  },
  {
    id: 'approvals',
    label: 'Approvals',
    icon: 'nav.approvals',
    to: '/dashboard/approvals',
    permission: 'actions.decide',
    plane: 'workspace',
    group: 'work',
  },
  {
    id: 'insights',
    label: 'Insights',
    icon: 'nav.insights',
    to: '/dashboard/insights',
    permission: 'workspace.metrics.view',
    plane: 'workspace',
    group: 'work',
  },
  {
    id: 'tools',
    label: 'Tools',
    icon: 'nav.tools',
    to: '/dashboard/tools',
    permission: 'tools.manage',
    plane: 'workspace',
    group: 'configure',
  },
  {
    id: 'connections',
    label: 'Connections',
    icon: 'nav.connections',
    to: '/dashboard/connections',
    permission: 'connections.manage',
    plane: 'workspace',
    group: 'configure',
  },
  {
    id: 'intake',
    label: 'Intake',
    icon: 'nav.intake',
    to: '/dashboard/intake',
    permission: 'api_keys.manage',
    plane: 'workspace',
    group: 'configure',
  },
  {
    id: 'case-types',
    label: 'Case types',
    icon: 'nav.case_types',
    to: '/dashboard/case-types',
    permission: 'case_types.manage',
    plane: 'workspace',
    group: 'configure',
  },
  {
    id: 'ledger',
    label: 'Ledger',
    icon: 'nav.ledger',
    to: '/dashboard/ledger',
    permission: 'ledger.view',
    plane: 'workspace',
    group: 'trust',
  },
  {
    id: 'audit',
    label: 'Audit',
    icon: 'nav.audit',
    to: '/dashboard/audit',
    permission: 'cases.view_content',
    plane: 'workspace',
    group: 'trust',
  },
  {
    id: 'team',
    label: 'Team',
    icon: 'nav.team',
    to: '/dashboard/team',
    permission: 'members.manage',
    plane: 'workspace',
    group: 'configure',
  },
  {
    id: 'safety',
    label: 'Safety',
    icon: 'nav.safety',
    to: '/dashboard/safety',
    permission: 'safety.manage',
    plane: 'workspace',
    group: 'configure',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'nav.settings',
    to: '/dashboard/settings',
    permission: 'model_profile.manage',
    plane: 'workspace',
    group: 'configure',
  },
  {
    id: 'platform',
    label: 'Health',
    icon: 'nav.platform',
    to: '/platform',
    permission: 'platform.health.view',
    plane: 'platform',
    group: 'platform',
  },
  {
    id: 'tenants',
    label: 'Tenants',
    icon: 'nav.tenants',
    to: '/platform/tenants',
    permission: 'platform.metrics.view',
    plane: 'platform',
    group: 'platform',
  },
  {
    id: 'break-glass',
    label: 'Break-glass',
    icon: 'common.lock',
    to: '/platform/break-glass',
    permission: 'platform.tenants.manage',
    plane: 'platform',
    group: 'platform',
  },
];

export function navFor(plane: Plane, permissions: readonly Permission[]): NavEntry[] {
  return NAV_ENTRIES.filter(
    (entry) => entry.plane === plane && permissions.includes(entry.permission),
  );
}

export function entryForPath(pathname: string): NavEntry | undefined {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return [...NAV_ENTRIES]
    .sort((a, b) => b.to.length - a.to.length)
    .find((entry) => clean === entry.to || clean.startsWith(`${entry.to}/`));
}

export function allowedAt(
  pathname: string,
  plane: Plane,
  permissions: readonly Permission[],
): boolean {
  const entry = entryForPath(pathname);
  if (!entry) return true;
  return entry.plane === plane && permissions.includes(entry.permission);
}

export function homeFor(plane: Plane, permissions: readonly Permission[]): string {
  if (plane === 'platform') return '/platform';
  return navFor('workspace', permissions)[0]?.to ?? '/dashboard/cases';
}
