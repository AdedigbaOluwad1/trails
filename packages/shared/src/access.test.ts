import { describe, expect, it } from 'vitest';
import {
  DECISION_PERMISSIONS,
  EVIDENCE_PERMISSIONS,
  PERMISSION_NAMES,
  PLATFORM_ROLE_NAMES,
  ROLE_NAMES,
  ROLE_PERMISSIONS,
  WORKSPACE_ROLE_NAMES,
  checkAccess,
  hasPermission,
  isPermissionName,
  isRoleName,
  permissionsOf,
  planeOf,
  planeOfPermission,
} from './access';

describe('role names', () => {
  it('splits the four roles across two planes', () => {
    expect([...PLATFORM_ROLE_NAMES, ...WORKSPACE_ROLE_NAMES].sort()).toEqual(
      [...ROLE_NAMES].sort(),
    );
    expect(planeOf('platform_operator')).toBe('platform');
    for (const role of WORKSPACE_ROLE_NAMES) expect(planeOf(role)).toBe('workspace');
  });

  it('recognises only known names', () => {
    expect(isRoleName('support')).toBe(true);
    expect(isRoleName('viewer')).toBe(false);
    expect(isRoleName(null)).toBe(false);
    expect(isPermissionName('actions.decide')).toBe(true);
    expect(isPermissionName('cases.act')).toBe(false);
  });
});

describe('permission bundles', () => {
  it('contains only known permissions, each once', () => {
    for (const role of ROLE_NAMES) {
      const bundle = permissionsOf(role);
      expect(new Set(bundle).size).toBe(bundle.length);
      for (const permission of bundle) expect(PERMISSION_NAMES).toContain(permission);
    }
  });

  it('grants every permission to at least one role', () => {
    const granted = new Set(ROLE_NAMES.flatMap((role) => ROLE_PERMISSIONS[role]));
    for (const permission of PERMISSION_NAMES) expect(granted.has(permission)).toBe(true);
  });

  it('keeps each role inside its own plane', () => {
    for (const role of ROLE_NAMES) {
      for (const permission of permissionsOf(role)) {
        expect(planeOfPermission(permission)).toBe(planeOf(role));
      }
    }
  });

  it('gives support no evidence permission', () => {
    for (const permission of EVIDENCE_PERMISSIONS) {
      expect(hasPermission('support', permission)).toBe(false);
    }
    expect(permissionsOf('support').filter((name) => name.startsWith('ledger.'))).toEqual([
      'ledger.view_own_status',
    ]);
  });

  it('gives support no decision or configuration permission', () => {
    for (const permission of DECISION_PERMISSIONS) {
      expect(hasPermission('support', permission)).toBe(false);
    }
    expect(hasPermission('support', 'cases.escalate')).toBe(false);
    expect(hasPermission('support', 'cases.escalate_request')).toBe(true);
    expect(permissionsOf('support').some((name) => name.endsWith('.manage'))).toBe(false);
  });

  it('gives the platform operator no case permission and nothing in the workspace plane', () => {
    const bundle = permissionsOf('platform_operator');
    expect(bundle.some((name) => name.startsWith('cases.'))).toBe(false);
    expect(bundle.every((name) => name.startsWith('platform.'))).toBe(true);
    for (const permission of [...EVIDENCE_PERMISSIONS, ...DECISION_PERMISSIONS]) {
      expect(hasPermission('platform_operator', permission)).toBe(false);
    }
  });

  it('gives no workspace role a platform permission', () => {
    for (const role of WORKSPACE_ROLE_NAMES) {
      expect(permissionsOf(role).some((name) => name.startsWith('platform.'))).toBe(false);
    }
  });

  it('keeps approval with analysts and configuration with admins', () => {
    for (const permission of DECISION_PERMISSIONS) {
      expect(hasPermission('analyst', permission)).toBe(true);
      expect(hasPermission('admin', permission)).toBe(false);
    }
    for (const permission of ['tools.manage', 'case_types.manage', 'safety.manage'] as const) {
      expect(hasPermission('admin', permission)).toBe(true);
      expect(hasPermission('analyst', permission)).toBe(false);
    }
    expect(hasPermission('analyst', 'values.reveal')).toBe(true);
    expect(hasPermission('admin', 'values.reveal')).toBe(false);
    expect(hasPermission('admin', 'access_log.view')).toBe(true);
    expect(hasPermission('analyst', 'access_log.view')).toBe(false);
  });

  it('denies everything without a role', () => {
    expect(hasPermission(null, 'cases.view_status')).toBe(false);
    expect(hasPermission(undefined, 'platform.health.view')).toBe(false);
  });
});

describe('checkAccess', () => {
  it('rejects a missing principal', () => {
    expect(checkAccess(null, 'workspace')).toBe('unauthenticated');
  });

  it('rejects a workspace session on the platform plane and the reverse', () => {
    expect(checkAccess({ plane: 'workspace', role: 'admin' }, 'platform')).toBe('wrong_plane');
    expect(checkAccess({ plane: 'platform', role: 'platform_operator' }, 'workspace')).toBe(
      'wrong_plane',
    );
  });

  it('rejects a session whose role does not belong to its plane', () => {
    expect(checkAccess({ plane: 'platform', role: 'admin' }, 'platform')).toBe('wrong_plane');
    expect(checkAccess({ plane: 'workspace', role: 'platform_operator' }, 'workspace')).toBe(
      'wrong_plane',
    );
  });

  it('checks the permission inside the right plane', () => {
    expect(
      checkAccess({ plane: 'workspace', role: 'support' }, 'workspace', 'cases.view_content'),
    ).toBe('missing_permission');
    expect(
      checkAccess({ plane: 'workspace', role: 'analyst' }, 'workspace', 'actions.decide'),
    ).toBeNull();
    expect(
      checkAccess(
        { plane: 'platform', role: 'platform_operator' },
        'platform',
        'platform.tenants.manage',
      ),
    ).toBeNull();
  });
});
