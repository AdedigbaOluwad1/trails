import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getListTenantsQueryKey,
  useCreateTenant,
  useListTenants,
  useResetTenantAdminMfa,
  useResetTenantAdminPassword,
  useRestoreTenant,
  useSuspendTenant,
} from '~/api/generated/platform/platform';
import type { Tenant } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { ReasonDialog } from '~/components/ui/reason-dialog';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { ResetMfaDialog } from '~/components/mfa/reset-mfa-dialog';
import { OneTimePasswordDialog, type IssuedPassword } from '~/components/one-time-password-dialog';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { Select } from '~/components/ui/select';
import { SkeletonTableRows } from '~/components/ui/skeleton';
import { cn } from '~/lib/cn';
import {
  EMPTY_TENANT_FORM,
  bucketLabel,
  slugFrom,
  validateTenant,
  type TenantForm,
} from '~/lib/tenant-form';
import { usePermissions } from '~/lib/use-permissions';

export function meta() {
  return [{ title: 'Tenants · trails' }];
}

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function OnboardDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (issued: IssuedPassword) => void;
}) {
  const client = useQueryClient();
  const create = useCreateTenant();
  const [form, setForm] = useState<TenantForm>(EMPTY_TENANT_FORM);
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);

  const close = () => {
    setForm(EMPTY_TENANT_FORM);
    setSlugEdited(false);
    setErrors({});
    setServerError(null);
    onClose();
  };

  const submit = () => {
    const found = validateTenant(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    create.mutate(
      {
        data: {
          name: form.name.trim(),
          slug: form.slug,
          plan: form.plan,
          region: form.region,
          first_admin_email: form.adminEmail,
          first_admin_name: form.adminName.trim(),
        },
      },
      {
        onSuccess: (tenant) => {
          void client.invalidateQueries({ queryKey: getListTenantsQueryKey() });
          toast.success('Workspace created.');
          onCreated({
            title: `${tenant.name} is ready`,
            name: form.adminName.trim(),
            email: tenant.first_admin.email,
            password: tenant.first_admin.one_time_password,
          });
          close();
        },
        onError: (c) => setServerError(messageOf(c, 'The workspace could not be created.')),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Onboard a workspace"
      description="You get a one-time password for the first admin to sign in with."
      size="lg"
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={create.isPending}
            loadingLabel="Creating…"
            onClick={submit}
          >
            Create workspace
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-2 gap-4 max-md:grid-cols-1"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {serverError ? (
          <div className="col-span-2 max-md:col-span-1">
            <Banner variant="danger">{serverError}</Banner>
          </div>
        ) : null}
        <Field label="Workspace name" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              autoFocus
              value={form.name}
              onChange={(e) =>
                setForm({
                  ...form,
                  name: e.target.value,
                  slug: slugEdited ? form.slug : slugFrom(e.target.value),
                })
              }
            />
          )}
        </Field>
        <Field label="Address" hint="Lowercase, with hyphens" error={errors.slug}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={form.slug}
              onChange={(e) => {
                setSlugEdited(true);
                setForm({ ...form, slug: e.target.value });
              }}
            />
          )}
        </Field>
        <Field label="Plan">
          {({ id }) => (
            <Select
              id={id}
              className="w-full"
              value={form.plan}
              onChange={(e) => setForm({ ...form, plan: e.target.value as TenantForm['plan'] })}
            >
              <option value="pilot">Pilot</option>
              <option value="standard">Standard</option>
              <option value="enterprise">Enterprise</option>
            </Select>
          )}
        </Field>
        <Field label="Region">
          {({ id }) => (
            <Select
              id={id}
              className="w-full"
              value={form.region}
              onChange={(e) => setForm({ ...form, region: e.target.value as TenantForm['region'] })}
            >
              <option value="ng">Nigeria</option>
              <option value="gh">Ghana</option>
              <option value="ke">Kenya</option>
              <option value="za">South Africa</option>
            </Select>
          )}
        </Field>
        <Field label="First admin's name" error={errors.adminName}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={form.adminName}
              onChange={(e) => setForm({ ...form, adminName: e.target.value })}
            />
          )}
        </Field>
        <Field label="First admin's email" error={errors.adminEmail}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              type="email"
              value={form.adminEmail}
              onChange={(e) => setForm({ ...form, adminEmail: e.target.value })}
            />
          )}
        </Field>
        <button type="submit" className="sr-only" tabIndex={-1}>
          Create workspace
        </button>
      </form>
    </Dialog>
  );
}

function ResetAdminDialog({
  tenant,
  onClose,
  onReset,
}: {
  tenant: Tenant | null;
  onClose: () => void;
  onReset: (issued: IssuedPassword) => void;
}) {
  const reset = useResetTenantAdminPassword();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setEmail('');
    setError(null);
    onClose();
  };

  const submit = () => {
    if (!tenant) return;
    if (!email.trim()) {
      setError("Enter the admin's email.");
      return;
    }
    setError(null);
    reset.mutate(
      { id: tenant.id, data: { email: email.trim() } },
      {
        onSuccess: (result) => {
          onReset({
            title: `New password for ${result.name}`,
            name: result.name,
            email: result.email,
            password: result.one_time_password,
          });
          close();
        },
        onError: (c) => setError(messageOf(c, 'The password could not be reset.')),
      },
    );
  };

  return (
    <Dialog
      open={tenant !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Reset an admin's password at ${tenant?.name ?? ''}`}
      description="Their current password stops working. You get a one-time password for them, and they choose their own on sign-in."
      size="sm"
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={reset.isPending}
            loadingLabel="Resetting…"
            onClick={submit}
          >
            Reset password
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {error ? <Banner variant="danger">{error}</Banner> : null}
        <Field label="Admin email">
          {({ id }) => (
            <Input
              id={id}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoFocus
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}

function ResetAdminMfaDialog({
  tenant,
  onClose,
  onDone,
}: {
  tenant: Tenant | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const reset = useResetTenantAdminMfa();
  const [error, setError] = useState<string | null>(null);

  return (
    <ResetMfaDialog
      open={tenant !== null}
      title={`Reset an admin's second factor at ${tenant?.name ?? ''}`}
      description="Their authenticator app and recovery codes stop working and they are signed out. They set up a new one on their next sign-in."
      askEmail
      pending={reset.isPending}
      error={error}
      onClose={() => {
        setError(null);
        onClose();
      }}
      onSubmit={({ reason, email }) => {
        if (!tenant) return;
        setError(null);
        reset.mutate(
          { id: tenant.id, data: { email, reason } },
          {
            onSuccess: (result) => {
              onDone(`Second factor reset for ${result.email}.`);
              onClose();
            },
            onError: (c) => setError(messageOf(c, 'The second factor could not be reset.')),
          },
        );
      }}
    />
  );
}

export default function PlatformTenants() {
  const client = useQueryClient();
  const permissions = usePermissions();
  const manage = permissions.has('platform.tenants.manage');
  const tenants = useListTenants({ page_size: 100 });
  const suspend = useSuspendTenant();
  const restore = useRestoreTenant();
  const [onboarding, setOnboarding] = useState(false);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);
  const [suspending, setSuspending] = useState<Tenant | null>(null);
  const [resettingFor, setResettingFor] = useState<Tenant | null>(null);
  const [resettingMfaFor, setResettingMfaFor] = useState<Tenant | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: getListTenantsQueryKey() });

  return (
    <>
      <PageHeader
        title="Tenants"
        subtitle="Plan, status and usage counts. Small numbers are hidden. There is no way to open a tenant's cases from here."
        actions={
          manage ? (
            <Button variant="primary" onClick={() => setOnboarding(true)}>
              <AppIcon name="common.plus" size={16} />
              Onboard workspace
            </Button>
          ) : undefined
        }
      />
      {tenants.isError ? (
        <ErrorCard
          message={messageOf(tenants.error, 'Tenants could not be loaded.')}
          onRetry={() => void tenants.refetch()}
          retrying={tenants.isFetching}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-card">
          <table className="w-full text-left text-small">
            <caption className="sr-only">Tenants</caption>
            <thead className="border-b border-border bg-surface-2 text-caption text-text-3">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Workspace
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Plan
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Cases
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Investigations
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Tokens
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Members
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Tools
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tenants.isPending ? (
                <tr>
                  <td colSpan={9} className="p-0">
                    <SkeletonTableRows rows={3} columns={8} />
                  </td>
                </tr>
              ) : tenants.data.items.length === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <EmptyState
                      icon="nav.tenants"
                      title="No workspaces yet"
                      description="Onboard the first one to get started."
                    />
                  </td>
                </tr>
              ) : (
                tenants.data.items.map((tenant) => (
                  <tr key={tenant.id} className="border-b border-border last:border-0">
                    <th scope="row" className="px-4 py-3 text-left font-medium">
                      {tenant.name}
                      <span className="block font-mono text-code font-normal text-text-3">
                        {tenant.slug} · {tenant.region}
                      </span>
                    </th>
                    <td className="px-4 py-3 capitalize">{tenant.plan}</td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-caption',
                          tenant.status === 'active'
                            ? 'bg-success-soft text-success'
                            : 'bg-warning-soft text-warning',
                        )}
                      >
                        {tenant.status === 'active' ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {bucketLabel(tenant.usage.cases_opened)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {bucketLabel(tenant.usage.investigations)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {bucketLabel(tenant.usage.tokens)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">{tenant.member_count}</td>
                    <td className="tabular px-4 py-3 text-text-2">
                      {tenant.tool_health.green} ok · {tenant.tool_health.amber} drifted ·{' '}
                      {tenant.tool_health.red} failing
                    </td>
                    <td className="px-4 py-3 text-right">
                      {manage ? (
                        <Button variant="ghost" size="sm" onClick={() => setResettingFor(tenant)}>
                          Reset admin password
                        </Button>
                      ) : null}
                      {manage ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setResettingMfaFor(tenant)}
                        >
                          Reset admin MFA
                        </Button>
                      ) : null}
                      {manage ? (
                        tenant.status === 'active' ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setError(null);
                              setSuspending(tenant);
                            }}
                          >
                            Suspend
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={restore.isPending && restore.variables?.id === tenant.id}
                            onClick={() =>
                              restore.mutate(
                                { id: tenant.id },
                                {
                                  onSuccess: () => {
                                    toast.success(`${tenant.name} restored.`);
                                    refresh();
                                  },
                                  onError: (c) =>
                                    toast.error(messageOf(c, 'It could not be restored.')),
                                },
                              )
                            }
                          >
                            Restore
                          </Button>
                        )
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <OnboardDialog open={onboarding} onClose={() => setOnboarding(false)} onCreated={setIssued} />
      <OneTimePasswordDialog issued={issued} onClose={() => setIssued(null)} />
      <ResetAdminMfaDialog
        tenant={resettingMfaFor}
        onClose={() => setResettingMfaFor(null)}
        onDone={(message) => toast.success(message)}
      />
      <ResetAdminDialog
        tenant={resettingFor}
        onClose={() => setResettingFor(null)}
        onReset={setIssued}
      />
      <ReasonDialog
        open={suspending !== null}
        title={`Suspend ${suspending?.name ?? ''}?`}
        description="New investigations and outgoing actions stop and sign-in is blocked. Nothing is deleted. The suspension is written to their ledger."
        confirmLabel="Suspend"
        tone="danger"
        pending={suspend.isPending}
        error={error}
        onCancel={() => {
          setSuspending(null);
          setError(null);
        }}
        onConfirm={(reason) => {
          if (!suspending) return;
          suspend.mutate(
            { id: suspending.id, data: { reason } },
            {
              onSuccess: () => {
                toast.success(`${suspending.name} suspended.`);
                setSuspending(null);
                setError(null);
                refresh();
              },
              onError: (c) => setError(messageOf(c, 'It could not be suspended.')),
            },
          );
        }}
      />
    </>
  );
}
