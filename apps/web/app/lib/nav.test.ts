import { describe, expect, it } from 'vitest';
import { MOCK_ROLE_PERMISSIONS } from '~/mocks/roles';
import { allowedAt, entryForPath, homeFor, navFor } from './nav';

const ids = (role: keyof typeof MOCK_ROLE_PERMISSIONS, plane: 'workspace' | 'platform') =>
  navFor(plane, MOCK_ROLE_PERMISSIONS[role]).map((e) => e.id);

describe('navigation by role', () => {
  it('shows an admin the configuration pages and no approvals', () => {
    const admin = ids('admin', 'workspace');
    expect(admin).toEqual(expect.arrayContaining(['tools', 'connections', 'case-types', 'safety']));
    expect(admin).not.toContain('approvals');
    expect(admin).not.toContain('platform');
  });

  it('shows an admin the intake page and an analyst not', () => {
    expect(ids('admin', 'workspace')).toContain('intake');
    expect(ids('analyst', 'workspace')).not.toContain('intake');
  });

  it('shows an analyst approvals and no configuration', () => {
    const analyst = ids('analyst', 'workspace');
    expect(analyst).toContain('approvals');
    expect(analyst).not.toContain('tools');
    expect(analyst).not.toContain('safety');
  });

  it('shows the audit trail to admins and analysts but not support', () => {
    expect(ids('admin', 'workspace')).toContain('audit');
    expect(ids('analyst', 'workspace')).toContain('audit');
    expect(ids('support', 'workspace')).not.toContain('audit');
  });

  it('shows support only cases', () => {
    expect(ids('support', 'workspace')).toEqual(['cases']);
  });

  it('shows an operator only the platform pages', () => {
    expect(ids('platform_operator', 'platform')).toEqual(['platform', 'tenants', 'break-glass']);
    expect(ids('platform_operator', 'workspace')).toEqual([]);
  });
});

describe('route access', () => {
  it('refuses a route the role lacks', () => {
    expect(allowedAt('/dashboard/tools', 'workspace', MOCK_ROLE_PERMISSIONS.analyst)).toBe(false);
    expect(allowedAt('/dashboard/tools/tool_1', 'workspace', MOCK_ROLE_PERMISSIONS.admin)).toBe(
      true,
    );
  });

  it('keeps the planes apart', () => {
    expect(allowedAt('/platform', 'workspace', MOCK_ROLE_PERMISSIONS.admin)).toBe(false);
    expect(allowedAt('/dashboard/cases', 'platform', MOCK_ROLE_PERMISSIONS.platform_operator)).toBe(
      false,
    );
  });

  it('matches the longest path', () => {
    expect(entryForPath('/platform/tenants')?.id).toBe('tenants');
    expect(entryForPath('/platform')?.id).toBe('platform');
  });

  it('picks a home page the role can open', () => {
    expect(homeFor('workspace', MOCK_ROLE_PERMISSIONS.support)).toBe('/dashboard/cases');
    expect(homeFor('platform', MOCK_ROLE_PERMISSIONS.platform_operator)).toBe('/platform');
  });
});
