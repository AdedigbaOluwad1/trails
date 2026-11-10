import type { Permission, Role } from '~/api/generated/model';

const ADMIN: Permission[] = [
  'workspace.metrics.view',
  'cases.view_content',
  'cases.view_status',
  'cases.create',
  'cases.note',
  'cases.escalate',
  'values.reveal',
  'tools.manage',
  'connections.manage',
  'case_types.manage',
  'simulator.run',
  'simulator.view',
  'safety.manage',
  'members.manage',
  'api_keys.manage',
  'webhooks.manage',
  'model_profile.manage',
  'break_glass.grant',
  'ledger.view',
  'ledger.verify',
  'proof.download',
  'access_log.view',
];

const ANALYST: Permission[] = [
  'workspace.metrics.view',
  'cases.view_content',
  'cases.view_status',
  'cases.create',
  'cases.note',
  'cases.escalate',
  'decisions.override',
  'actions.decide',
  'values.reveal',
  'simulator.view',
  'ledger.view',
  'ledger.verify',
  'proof.download',
];

const SUPPORT: Permission[] = [
  'cases.view_status',
  'cases.create',
  'cases.note',
  'cases.escalate_request',
  'ledger.view_own_status',
];

const OPERATOR: Permission[] = [
  'platform.health.view',
  'platform.metrics.view',
  'platform.tenants.manage',
];

export const MOCK_ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  platform_operator: OPERATOR,
  admin: ADMIN,
  analyst: ANALYST,
  support: SUPPORT,
};

export const MOCK_IDENTITIES: { identity: string; role: Role; name: string }[] = [
  { identity: 'admin@acme.test', role: 'admin', name: 'Amaka Obi' },
  { identity: 'admin2@acme.test', role: 'admin', name: 'Chidi Eze' },
  { identity: 'analyst@acme.test', role: 'analyst', name: 'Tunde Bello' },
  { identity: 'support@acme.test', role: 'support', name: 'Zainab Musa' },
  { identity: 'operator@trails.test', role: 'platform_operator', name: 'Ops Operator' },
];

export function roleForIdentity(identity: string | null): {
  role: Role;
  name: string;
  email: string;
} {
  const lowered = (identity ?? '').toLowerCase();
  const found =
    MOCK_IDENTITIES.find((entry) => entry.identity === lowered) ??
    MOCK_IDENTITIES.find((entry) => lowered.startsWith(entry.role.split('_')[0] ?? '')) ??
    MOCK_IDENTITIES[0]!;
  return { role: found.role, name: found.name, email: lowered || found.identity };
}
