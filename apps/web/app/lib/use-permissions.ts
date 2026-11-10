import type { Permission as SessionPermission } from '~/api/generated/model';
import { useSession } from '~/api/hooks';
import type { Permission as LegacyPermission } from '@trails/shared';

const LEGACY: Record<LegacyPermission, readonly SessionPermission[]> = {
  'cases.view': ['cases.view_status'],
  'audit.view': ['ledger.view'],
  'cases.act': ['actions.decide', 'decisions.override'],
  'settings.edit': ['safety.manage', 'model_profile.manage'],
  'demo.use': ['safety.manage'],
  'team.manage': ['members.manage'],
};

export function usePermissions() {
  const session = useSession();
  const granted: readonly SessionPermission[] = session.data?.permissions ?? [];
  const has = (permission: SessionPermission) => granted.includes(permission);
  return {
    session: session.data,
    role: session.data?.user.role,
    plane: session.data?.plane,
    ready: session.isSuccess,
    has,
    can: (permission: LegacyPermission) => LEGACY[permission].some(has),
  };
}
