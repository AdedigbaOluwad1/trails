import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getListApiKeysQueryKey,
  getListBreakGlassGrantsQueryKey,
  getListWebhooksQueryKey,
  useCreateApiKey,
  useCreateBreakGlassGrant,
  useCreateWebhook,
  useDeleteWebhook,
  useGetModelProfile,
  useListApiKeys,
  useListBreakGlassGrants,
  useListWebhookDeliveries,
  useListWebhooks,
  useRevokeApiKey,
  useRevokeBreakGlassGrant,
  useSetModelProfile,
  useUpdateWebhook,
} from '~/api/generated/settings/settings';
import { WebhookEndpointEventsItem, type WebhookEndpoint } from '~/api/generated/model';
import { useConfig, useProfiles, useSaveConfig, useTestProfile } from '~/api/hooks';
import type { FxRates } from '~/api/generated/model';
import { CURRENCY_SYMBOLS, FX_CURRENCIES, formatNaira, nairaToMinor } from '@trails/shared';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { SecretOnce } from '~/components/settings/secret-once';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Dialog } from '~/components/ui/dialog';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input, Textarea } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonCard } from '~/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { cn } from '~/lib/cn';
import { usePermissions } from '~/lib/use-permissions';

export function meta() {
  return [{ title: 'Settings · trails' }];
}

const EVENTS = Object.values(WebhookEndpointEventsItem);

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function ModelTab() {
  const client = useQueryClient();
  const profiles = useProfiles();
  const selected = useGetModelProfile();
  const set = useSetModelProfile();
  const [confirm, setConfirm] = useState<string | null>(null);
  const test = useTestProfile();
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latency?: number;
    error?: string;
  } | null>(null);

  if (profiles.isError || selected.isError) {
    return (
      <ErrorCard
        message="The model settings could not be loaded."
        onRetry={() => {
          void profiles.refetch();
          void selected.refetch();
        }}
      />
    );
  }
  if (profiles.isPending || selected.isPending) return <SkeletonCard className="h-48" />;

  const choose = (name: string) =>
    set.mutate(
      { data: { active_profile: name } },
      {
        onSuccess: () => {
          void client.invalidateQueries({ queryKey: ['/api/v1/settings/model-profile'] });
          void profiles.refetch();
          toast.success('Model changed.');
          setConfirm(null);
        },
        onError: (c) => toast.error(messageOf(c, 'The model could not be changed.')),
      },
    );

  const target = profiles.data.find((p) => p.name === confirm);

  const runTest = () => {
    setTestResult(null);
    test.mutate(selected.data.active_profile, {
      onSuccess: (result) =>
        setTestResult({ ok: result.ok, latency: result.latency_ms, error: result.error }),
      onError: (c) =>
        setTestResult({ ok: false, error: messageOf(c, 'The test could not be run.') }),
    });
  };

  return (
    <SectionCard
      title="Model"
      description="Where investigations run. Hosted models receive masked case data."
    >
      <fieldset>
        <legend className="sr-only">Active model</legend>
        <div className="grid gap-3 md:grid-cols-2">
          {profiles.data.map((profile) => {
            const active = selected.data.active_profile === profile.name;
            const onprem = profile.kind === 'onprem';
            return (
              <label
                key={profile.name}
                className={cn(
                  'group relative flex cursor-pointer flex-col gap-4 rounded-lg border p-4 text-small transition-colors duration-fast ease-standard focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus',
                  active
                    ? 'border-accent bg-accent-soft'
                    : 'border-border bg-surface hover:border-control-border',
                  set.isPending && 'cursor-not-allowed opacity-70',
                )}
              >
                <input
                  type="radio"
                  name="model-profile"
                  className="peer sr-only"
                  checked={active}
                  disabled={set.isPending}
                  onChange={() =>
                    profile.kind === 'hosted' ? setConfirm(profile.name) : choose(profile.name)
                  }
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute right-4 top-4 flex size-5 items-center justify-center rounded-full border-2 bg-surface transition-colors duration-fast ease-standard',
                    active ? 'border-accent' : 'border-control-border',
                  )}
                >
                  <span
                    className={cn(
                      'size-2.5 rounded-full bg-accent transition-transform duration-fast ease-standard',
                      active ? 'scale-100' : 'scale-0',
                    )}
                  />
                </span>
                <span
                  className={cn(
                    'flex size-10 items-center justify-center rounded-md',
                    active ? 'bg-surface text-accent-text' : 'bg-surface-2 text-text-2',
                  )}
                >
                  <AppIcon name={onprem ? 'provider.onprem' : 'provider.hosted'} size={24} />
                </span>
                <span className="flex flex-col gap-1">
                  <span className="text-body font-semibold text-text">{profile.label}</span>
                  <span className="font-mono text-code text-text-2">{profile.model}</span>
                </span>
                <span className="flex items-center gap-2 border-t border-border pt-3 text-text-2">
                  <AppIcon name={onprem ? 'common.lock' : 'common.info'} size={16} />
                  {onprem ? 'Stays on your infrastructure' : 'Hosted. Receives masked case data.'}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-md bg-surface-2 px-4 py-3">
        <p className="text-small text-text-2">
          Active:{' '}
          <span className="font-medium text-text">
            {profiles.data.find((p) => p.name === selected.data.active_profile)?.label ??
              selected.data.active_profile}
          </span>
        </p>
        <Button
          className="ml-auto"
          variant="secondary"
          size="sm"
          loading={test.isPending}
          loadingLabel="Testing…"
          onClick={runTest}
        >
          Test connection
        </Button>
        {testResult ? (
          <p
            role="status"
            className={cn('basis-full text-small', testResult.ok ? 'text-success' : 'text-danger')}
          >
            {testResult.ok ? `Connected · ${testResult.latency} ms` : testResult.error}
          </p>
        ) : null}
      </div>
      <Dialog
        open={target !== undefined}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        tone="warning"
        size="sm"
        title="Switch to a hosted model?"
        description="Masked case data will be sent to the model provider."
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Keep the current model
            </Button>
            <Button
              variant="primary"
              loading={set.isPending}
              onClick={() => confirm && choose(confirm)}
            >
              Switch
            </Button>
          </>
        }
      />
    </SectionCard>
  );
}

type RateDraft = Record<(typeof FX_CURRENCIES)[number], string>;

function draftFrom(rates: FxRates): RateDraft {
  return Object.fromEntries(
    FX_CURRENCIES.map((code) => {
      const kobo = rates[code];
      return [code, kobo === undefined ? '' : String(kobo / 100)];
    }),
  ) as RateDraft;
}

function parseRate(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const naira = Number(trimmed);
  if (!Number.isFinite(naira) || naira <= 0) return null;
  const kobo = nairaToMinor(naira);
  return kobo > 0 ? kobo : null;
}

function FxRatesEditor({ rates }: { rates: FxRates }) {
  const save = useSaveConfig();
  const [draft, setDraft] = useState<RateDraft>(() => draftFrom(rates));
  const [error, setError] = useState<string | null>(null);
  const parsed = FX_CURRENCIES.map((code) => [code, parseRate(draft[code])] as const);
  const invalid = parsed.filter(([, value]) => value === null).map(([code]) => code);
  const next: FxRates = Object.fromEntries(
    parsed.flatMap(([code, value]) => (typeof value === 'number' ? [[code, value]] : [])),
  );
  const unchanged = FX_CURRENCIES.every((code) => rates[code] === next[code]);
  const none = FX_CURRENCIES.every((code) => rates[code] === undefined);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        save.mutate(
          { fx_rates: next },
          {
            onSuccess: (config) => {
              setDraft(draftFrom(config.fx_rates));
              toast.success('Exchange rates saved.');
            },
            onError: (c) => setError(messageOf(c, 'The exchange rates could not be saved.')),
          },
        );
      }}
    >
      {error ? <Banner variant="danger">{error}</Banner> : null}
      {none ? (
        <p className="text-small text-text-2">
          No exchange rates are set. Cases in a currency other than naira wait for a person until
          their rate is entered here.
        </p>
      ) : null}
      <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
        {FX_CURRENCIES.map((code) => {
          const current = rates[code];
          return (
            <Field
              key={code}
              label={`Naira per 1 ${CURRENCY_SYMBOLS[code]} (${code})`}
              hint={current === undefined ? 'No rate set' : `Now ${formatNaira(current)}`}
              error={invalid.includes(code) ? 'Enter a positive amount in naira.' : undefined}
            >
              {({ id, describedBy, invalid: bad }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  invalid={bad}
                  inputMode="decimal"
                  placeholder="1500"
                  value={draft[code]}
                  onChange={(e) => setDraft({ ...draft, [code]: e.target.value })}
                />
              )}
            </Field>
          );
        })}
      </div>
      <div>
        <Button
          type="submit"
          variant="primary"
          loading={save.isPending}
          loadingLabel="Saving…"
          disabled={invalid.length > 0 || unchanged}
        >
          Save rates
        </Button>
      </div>
    </form>
  );
}

function PolicyTab() {
  const config = useConfig();
  return (
    <SectionCard
      title="Exchange rates"
      description="Caps such as the auto-resolve limit are in naira. A case in another currency is converted with these rates before it is compared. Leave a rate empty to keep that currency out of automatic handling."
    >
      {config.isError ? (
        <ErrorCard
          message={messageOf(config.error, 'The policy settings could not be loaded.')}
          onRetry={() => void config.refetch()}
        />
      ) : config.isPending ? (
        <SkeletonCard className="h-32" />
      ) : (
        <FxRatesEditor key={JSON.stringify(config.data.fx_rates)} rates={config.data.fx_rates} />
      )}
    </SectionCard>
  );
}

function ApiKeysTab() {
  const client = useQueryClient();
  const keys = useListApiKeys();
  const create = useCreateApiKey();
  const revoke = useRevokeApiKey();
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: getListApiKeysQueryKey() });

  return (
    <SectionCard
      title="API keys"
      description="Used by your systems to open cases. The secret is shown once, when you create the key."
    >
      <form
        className="mb-4 flex flex-wrap items-start gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          create.mutate(
            { data: { name: name.trim() } },
            {
              onSuccess: (created) => {
                setSecret(created.secret);
                setName('');
                refresh();
              },
              onError: (c) => setError(messageOf(c, 'The key could not be created.')),
            },
          );
        }}
      >
        <Field
          label="New key name"
          error={
            error ??
            (name.length > 0 && name.trim().length < 2 ? 'Use at least 2 characters.' : undefined)
          }
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="w-64"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="primary"
          className="mt-5.5 max-md:mt-0"
          loading={create.isPending}
          disabled={name.trim().length < 2}
        >
          Create key
        </Button>
      </form>
      {keys.isError ? (
        <ErrorCard
          message={messageOf(keys.error, 'Keys could not be loaded.')}
          onRetry={() => void keys.refetch()}
        />
      ) : keys.isPending ? (
        <SkeletonCard className="h-24" />
      ) : keys.data.items.length === 0 ? (
        <EmptyState
          icon="common.key"
          title="No API keys"
          description="Create one to let your systems open cases."
        />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {keys.data.items.map((key) => (
            <li
              key={key.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-small"
            >
              <span className="font-medium">{key.name}</span>
              <span className="font-mono text-code text-text-2">{key.key_prefix}…</span>
              <span className="text-text-3">
                {key.last_used_at ? (
                  <>
                    Last used <RelativeTime at={key.last_used_at} />
                  </>
                ) : (
                  'Never used'
                )}
              </span>
              {key.revoked_at ? (
                <span className="rounded-full bg-surface-3 px-2.5 py-0.5 text-caption text-text-2">
                  Revoked
                </span>
              ) : (
                <Button
                  className="ml-auto"
                  variant="ghost"
                  size="sm"
                  loading={revoke.isPending && revoke.variables?.id === key.id}
                  onClick={() =>
                    revoke.mutate(
                      { id: key.id },
                      {
                        onSuccess: () => {
                          toast.success('Key revoked.');
                          refresh();
                        },
                      },
                    )
                  }
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <SecretOnce title="Your new API key" secret={secret} onClose={() => setSecret(null)} />
    </SectionCard>
  );
}

function Deliveries({ id }: { id: string }) {
  const deliveries = useListWebhookDeliveries(id);
  if (deliveries.isPending) return <p className="text-small text-text-2">Loading deliveries…</p>;
  if (deliveries.isError)
    return <p className="text-small text-danger">Deliveries could not be loaded.</p>;
  if (deliveries.data.items.length === 0)
    return <p className="text-small text-text-2">Nothing delivered yet.</p>;
  return (
    <ul className="flex flex-col gap-1 text-small">
      {deliveries.data.items.map((d) => (
        <li key={d.id} className="flex gap-4">
          <span className={d.ok ? 'text-success' : 'text-danger'}>
            {d.ok ? 'Delivered' : 'Failed'}
          </span>
          <span className="font-mono text-code">{d.event}</span>
          <span className="tabular text-text-3">
            HTTP {d.status ?? '—'}, attempt {d.attempt}
          </span>
          <RelativeTime at={d.created_at} className="ml-auto text-text-3" />
        </li>
      ))}
    </ul>
  );
}

function WebhooksTab() {
  const client = useQueryClient();
  const hooks = useListWebhooks();
  const create = useCreateWebhook();
  const update = useUpdateWebhook();
  const remove = useDeleteWebhook();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const [events, setEvents] = useState<WebhookEndpoint['events']>([]);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [showing, setShowing] = useState<string | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: getListWebhooksQueryKey() });
  const valid =
    name.trim().length >= 2 && /^https:\/\/[^\s/]+\.[^\s]+/.test(url) && events.length > 0;

  return (
    <SectionCard
      title="Webhooks"
      description="Where trails sends events. Each delivery is signed with the secret shown at creation."
      action={
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
          <AppIcon name="common.plus" size={16} />
          Add webhook
        </Button>
      }
    >
      {hooks.isError ? (
        <ErrorCard
          message={messageOf(hooks.error, 'Webhooks could not be loaded.')}
          onRetry={() => void hooks.refetch()}
        />
      ) : hooks.isPending ? (
        <SkeletonCard className="h-24" />
      ) : hooks.data.items.length === 0 ? (
        <EmptyState
          icon="common.webhook"
          title="No webhooks"
          description="Add one to hear about decisions and actions."
        />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {hooks.data.items.map((hook) => (
            <li key={hook.id} className="py-3 text-small">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-medium">{hook.name}</span>
                <span className="font-mono text-code text-text-2">{hook.url}</span>
                <span className={hook.status === 'active' ? 'text-success' : 'text-text-3'}>
                  {hook.status === 'active' ? 'Active' : 'Paused'}
                </span>
                {hook.last_delivery_ok === false ? (
                  <span className="text-danger">Last delivery failed</span>
                ) : null}
                <span className="ml-auto flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowing(showing === hook.id ? null : hook.id)}
                  >
                    Deliveries
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      update.mutate(
                        {
                          id: hook.id,
                          data: { status: hook.status === 'active' ? 'disabled' : 'active' },
                        },
                        { onSuccess: refresh },
                      )
                    }
                  >
                    {hook.status === 'active' ? 'Pause' : 'Resume'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      remove.mutate(
                        { id: hook.id },
                        {
                          onSuccess: () => {
                            toast.success('Webhook removed.');
                            refresh();
                          },
                        },
                      )
                    }
                  >
                    Delete
                  </Button>
                </span>
              </div>
              <p className="mt-1 text-text-3">{hook.events.join(', ')}</p>
              {showing === hook.id ? (
                <div className="mt-3 rounded-md bg-surface-2 p-3">
                  <Deliveries id={hook.id} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            setOpen(false);
            setError(null);
          }
        }}
        title="Add a webhook"
        size="lg"
        actions={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={create.isPending}
              disabled={!valid}
              onClick={() =>
                create.mutate(
                  { data: { name: name.trim(), url, events } },
                  {
                    onSuccess: (created) => {
                      setOpen(false);
                      setName('');
                      setUrl('https://');
                      setEvents([]);
                      setSecret(created.signing_secret);
                      refresh();
                    },
                    onError: (c) => setError(messageOf(c, 'The webhook could not be added.')),
                  },
                )
              }
            >
              Add webhook
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error ? <Banner variant="danger">{error}</Banner> : null}
          <Field label="Name">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <Field label="URL" hint="Must be https.">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="font-mono"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            )}
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-small font-medium">Events</legend>
            {EVENTS.map((event) => (
              <label key={event} className="flex items-center gap-2 text-small">
                <Checkbox
                  checked={events.includes(event)}
                  onCheckedChange={(checked) =>
                    setEvents(checked ? [...events, event] : events.filter((x) => x !== event))
                  }
                />
                <span className="font-mono text-code">{event}</span>
              </label>
            ))}
          </fieldset>
        </div>
      </Dialog>
      <SecretOnce
        title="Your webhook signing secret"
        secret={secret}
        onClose={() => setSecret(null)}
      />
    </SectionCard>
  );
}

function BreakGlassTab() {
  const client = useQueryClient();
  const grants = useListBreakGlassGrants();
  const create = useCreateBreakGlassGrant();
  const revoke = useRevokeBreakGlassGrant();
  const [email, setEmail] = useState('');
  const [cases, setCases] = useState('');
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [error, setError] = useState<string | null>(null);
  const ids = cases.split(/[\s,]+/).filter(Boolean);
  const valid =
    /^\S+@\S+\.\S+$/.test(email) &&
    ids.length > 0 &&
    reason.trim().length >= 10 &&
    Number(minutes) >= 5 &&
    Number(minutes) <= 240;
  const refresh = () =>
    void client.invalidateQueries({ queryKey: getListBreakGlassGrantsQueryKey() });

  return (
    <SectionCard
      title="Break glass"
      description="Let a platform operator read named cases for a short time. Every read is logged to your ledger."
    >
      <form
        className="mb-6 grid grid-cols-2 gap-4 max-md:grid-cols-1"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          create.mutate(
            {
              data: {
                operator_email: email,
                case_ids: ids,
                reason: reason.trim(),
                duration_minutes: Number(minutes),
              },
            },
            {
              onSuccess: () => {
                toast.success('Access granted.');
                setEmail('');
                setCases('');
                setReason('');
                refresh();
              },
              onError: (c) => setError(messageOf(c, 'The grant could not be created.')),
            },
          );
        }}
      >
        {error ? (
          <div className="col-span-2 max-md:col-span-1">
            <Banner variant="danger">{error}</Banner>
          </div>
        ) : null}
        <Field label="Operator email">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <Field label="Minutes" hint="5 to 240">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              inputMode="numeric"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          )}
        </Field>
        <Field label="Case ids" hint="Separated by commas or spaces">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              className="font-mono"
              value={cases}
              onChange={(e) => setCases(e.target.value)}
            />
          )}
        </Field>
        <Field label="Reason" hint="At least 10 characters">
          {({ id, describedBy }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              className="min-h-10"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        <div>
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!valid}>
            Grant access
          </Button>
        </div>
      </form>
      {grants.isError ? (
        <ErrorCard
          message={messageOf(grants.error, 'Grants could not be loaded.')}
          onRetry={() => void grants.refetch()}
        />
      ) : grants.isPending ? (
        <SkeletonCard className="h-16" />
      ) : grants.data.items.length === 0 ? (
        <p className="text-small text-text-2">
          No grants. Platform operators cannot read any of your cases.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {grants.data.items.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-small">
              <span className="font-medium">{g.operator_email}</span>
              <span className="font-mono text-code text-text-2">{g.case_ids.join(', ')}</span>
              <span className="text-text-2">{g.status}</span>
              <span className="tabular text-text-3">{g.reads} reads</span>
              {g.status === 'active' || g.status === 'pending' ? (
                <Button
                  className="ml-auto"
                  variant="ghost"
                  size="sm"
                  onClick={() => revoke.mutate({ id: g.id }, { onSuccess: refresh })}
                >
                  Revoke
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export default function Settings() {
  const permissions = usePermissions();
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Model, policy, keys, webhooks and outside access for this workspace."
      />
      <Tabs defaultValue="model">
        <TabsList label="Settings sections">
          {permissions.has('model_profile.manage') ? (
            <TabsTrigger value="model">Model</TabsTrigger>
          ) : null}
          {permissions.can('settings.edit') ? (
            <TabsTrigger value="policy">Policy</TabsTrigger>
          ) : null}
          {permissions.has('api_keys.manage') ? (
            <TabsTrigger value="keys">API keys</TabsTrigger>
          ) : null}
          {permissions.has('webhooks.manage') ? (
            <TabsTrigger value="webhooks">Webhooks</TabsTrigger>
          ) : null}
          {permissions.has('break_glass.grant') ? (
            <TabsTrigger value="glass">Break glass</TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="model" className="mt-6">
          <ModelTab />
        </TabsContent>
        <TabsContent value="policy" className="mt-6">
          <PolicyTab />
        </TabsContent>
        <TabsContent value="keys" className="mt-6">
          <ApiKeysTab />
        </TabsContent>
        <TabsContent value="webhooks" className="mt-6">
          <WebhooksTab />
        </TabsContent>
        <TabsContent value="glass" className="mt-6">
          <BreakGlassTab />
        </TabsContent>
      </Tabs>
    </>
  );
}
