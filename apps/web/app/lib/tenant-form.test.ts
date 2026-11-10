import { describe, expect, it } from 'vitest';
import { EMPTY_TENANT_FORM, bucketLabel, slugFrom, validateTenant } from './tenant-form';

describe('tenant form', () => {
  it('derives a valid slug from a name', () => {
    expect(slugFrom('Kora Pay Ltd.')).toBe('kora-pay-ltd');
    expect(slugFrom('  --Acme!! ')).toBe('acme');
  });

  it('requires every field', () => {
    expect(Object.keys(validateTenant(EMPTY_TENANT_FORM)).sort()).toEqual([
      'adminEmail',
      'adminName',
      'name',
      'slug',
    ]);
    expect(
      validateTenant({
        ...EMPTY_TENANT_FORM,
        name: 'Acme',
        slug: 'acme',
        adminName: 'Ada',
        adminEmail: 'ada@acme.test',
      }),
    ).toEqual({});
  });

  it('hides small counts', () => {
    expect(bucketLabel({ value: null, below_threshold: true })).toBe('Under 10');
    expect(bucketLabel({ value: 1240, below_threshold: false })).toMatch(/1.?240/);
  });
});
