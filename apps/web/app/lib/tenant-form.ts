import type { BucketedCount, CreateTenantBody } from '~/api/generated/model';

export interface TenantForm {
  name: string;
  slug: string;
  plan: CreateTenantBody['plan'];
  region: CreateTenantBody['region'];
  adminName: string;
  adminEmail: string;
}

export const EMPTY_TENANT_FORM: TenantForm = {
  name: '',
  slug: '',
  plan: 'pilot',
  region: 'ng',
  adminName: '',
  adminEmail: '',
};

export function slugFrom(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function validateTenant(form: TenantForm): Record<string, string> {
  const errors: Record<string, string> = {};
  if (form.name.trim().length < 2) errors.name = 'Use at least 2 characters.';
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(form.slug)) {
    errors.slug = 'Start with a letter. Use lowercase letters, digits and hyphens.';
  }
  if (form.adminName.trim().length < 2) errors.adminName = 'Use at least 2 characters.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.adminEmail))
    errors.adminEmail = 'Enter an email address.';
  return errors;
}

export function bucketLabel(count: BucketedCount): string {
  return count.below_threshold || count.value === null
    ? 'Under 10'
    : count.value.toLocaleString('en-NG');
}
