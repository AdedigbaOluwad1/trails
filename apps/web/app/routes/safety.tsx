import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getGetSafetySettingsQueryKey,
  useCancelSafetyChange,
  useConfirmSafetyChange,
  useGetSafetySettings,
  useProposeSafetyChange,
  useUpdateSafetySettings,
} from '~/api/generated/settings/settings';
import type { SafetySettings } from '~/api/generated/model';
import { getGetSessionQueryKey } from '~/api/generated/session/session';
import { ApiError } from '~/api/errors';
import { EnableDialog, type GatedSwitch } from '~/components/safety/enable-dialog';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input } from '~/components/ui/field';
import { Switch } from '~/components/ui/form-controls';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonCard } from '~/components/ui/skeleton';
import { formatNaira } from '@trails/shared';
import { usePermissions } from '~/lib/use-permissions';

export function meta() {
  return [{ title: 'Safety · trails' }];
}

const SWITCH_LABELS: Record<string, string> = {
  auto_resolve_enabled: 'auto-resolve',
  auto_execute_enabled: 'auto-execution',
  shadow_mode: 'shadow mode',
  kill_switch: 'the kill switch',
};

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function Row({
  title,
  description,
  control,
}: {
  title: string;
  description: string;
  control: React.ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-6 py-4">
      <div className="flex flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-small text-text-2">{description}</span>
      </div>
      {control}
    </li>
  );
}

export default function Safety() {
  const client = useQueryClient();
  const { session } = usePermissions();
  const settings = useGetSafetySettings();
  const update = useUpdateSafetySettings();
  const propose = useProposeSafetyChange();
  const confirm = useConfirmSafetyChange();
  const cancel = useCancelSafetyChange();
  const [enabling, setEnabling] = useState<GatedSwitch | null>(null);
  const [killConfirm, setKillConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [limit, setLimit] = useState<string | null>(null);

  const refresh = () => {
    void client.invalidateQueries({ queryKey: getGetSafetySettingsQueryKey() });
    void client.invalidateQueries({ queryKey: getGetSessionQueryKey() });
  };

  if (settings.isError) {
    return (
      <>
        <PageHeader title="Safety" />
        <ErrorCard
          message={messageOf(settings.error, 'Safety settings could not be loaded.')}
          onRetry={() => void settings.refetch()}
          retrying={settings.isFetching}
        />
      </>
    );
  }
  if (settings.isPending) return <SkeletonCard className="h-96" />;

  const s: SafetySettings = settings.data;
  const me = session?.user;
  const patch = (body: Parameters<typeof update.mutate>[0]['data'], done: string) =>
    update.mutate(
      { data: body },
      {
        onSuccess: () => {
          toast.success(done);
          setError(null);
          refresh();
        },
        onError: (c) => setError(messageOf(c, 'The change was not saved.')),
      },
    );

  const submitCaps = () => {
    const body: Parameters<typeof update.mutate>[0]['data'] = {};
    if (amount !== null) {
      const naira = Number(amount.replace(/,/g, ''));
      if (amount.trim() === '') body.daily_amount_cap_minor = null;
      else if (!Number.isFinite(naira) || naira < 0)
        return setError('Enter the cap in naira, for example 2000000.');
      else body.daily_amount_cap_minor = Math.round(naira * 100);
    }
    if (limit !== null) {
      const n = Number(limit);
      if (limit.trim() === '') body.daily_action_limit = null;
      else if (!Number.isInteger(n) || n < 1)
        return setError('The daily limit is a whole number of at least 1.');
      else body.daily_action_limit = n;
    }
    patch(body, 'Limits saved.');
    setAmount(null);
    setLimit(null);
  };

  const gated = (name: GatedSwitch, on: boolean) =>
    on ? (
      <Button
        variant="secondary"
        onClick={() =>
          propose.mutate(
            { data: { switch: name, value: false, reason: `Turned off from the safety page.` } },
            {
              onSuccess: () => {
                toast.success(`Turned off ${SWITCH_LABELS[name]}.`);
                refresh();
              },
              onError: (c) => setError(messageOf(c, 'The change was not saved.')),
            },
          )
        }
      >
        Turn off
      </Button>
    ) : (
      <Button
        variant="primary"
        onClick={() => {
          setError(null);
          setEnabling(name);
        }}
      >
        Turn on…
      </Button>
    );

  return (
    <>
      <PageHeader
        title="Safety"
        subtitle="How much the agent may do on its own, and the switches that stop it."
      />
      {s.kill_switch ? (
        <Banner variant="danger" title="The kill switch is on" className="mb-6">
          New investigations wait and no actions are sent until it is turned off. Held cases start
          again then.
        </Banner>
      ) : null}
      {error ? (
        <Banner variant="danger" className="mb-6">
          {error}
        </Banner>
      ) : null}
      <SectionCard title="Deployment" className="mb-6">
        {session?.deployment_mode === 'sealed' ? (
          <p className="text-small text-text">
            <span className="font-medium text-success">Sealed.</span> trails, its tools and its
            model only reach hosts inside your network, plus any host your operators allowed by
            name. A model or connection outside it is refused when it is saved and again when it is
            called. The mode is recorded in the ledger.
          </p>
        ) : (
          <p className="text-small text-text">
            <span className="font-medium">Hosted.</span> trails runs on our infrastructure. Tools
            reach your systems over https to the hosts you allow, and the model can be hosted or
            on-premise.
          </p>
        )}
      </SectionCard>

      {s.pending_changes.length > 0 ? (
        <SectionCard title="Waiting for a second admin" className="mb-6">
          <ul className="flex flex-col divide-y divide-border">
            {s.pending_changes.map((change) => {
              const mine = change.proposed_by === me?.email || change.proposed_by === me?.id;
              return (
                <li key={change.id} className="flex flex-wrap items-center gap-4 py-3 text-small">
                  <span>
                    <strong>{change.proposed_by}</strong> wants to turn{' '}
                    {change.value ? 'on' : 'off'} {SWITCH_LABELS[change.switch]}.
                  </span>
                  <RelativeTime at={change.proposed_at} className="text-text-3" />
                  <span className="ml-auto flex gap-2">
                    {mine ? (
                      <>
                        <span className="self-center text-text-2">
                          A different admin has to confirm.
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          loading={cancel.isPending}
                          onClick={() => cancel.mutate({ id: change.id }, { onSuccess: refresh })}
                        >
                          Withdraw
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={confirm.isPending}
                          onClick={() =>
                            confirm.mutate(
                              { id: change.id },
                              {
                                onSuccess: () => {
                                  toast.success('Confirmed.');
                                  refresh();
                                },
                                onError: (c) =>
                                  setError(messageOf(c, 'It could not be confirmed.')),
                              },
                            )
                          }
                        >
                          Confirm
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => cancel.mutate({ id: change.id }, { onSuccess: refresh })}
                        >
                          Decline
                        </Button>
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </SectionCard>
      ) : null}

      <SectionCard title="Switches">
        <ul className="flex flex-col divide-y divide-border">
          <Row
            title="Shadow mode"
            description="Actions are recorded as if sent, but nothing leaves. Keep this on while you build trust."
            control={
              <Switch
                aria-label="Shadow mode"
                checked={s.shadow_mode}
                disabled={update.isPending}
                onCheckedChange={(checked) =>
                  patch(
                    { shadow_mode: checked },
                    checked ? 'Shadow mode is on.' : 'Shadow mode is off.',
                  )
                }
              />
            }
          />
          <Row
            title="Auto-resolve"
            description={
              s.auto_resolve_enabled
                ? 'On. Cases the rules allow close without a person.'
                : 'Off. A person decides every case.'
            }
            control={gated('auto_resolve_enabled', s.auto_resolve_enabled)}
          />
          <Row
            title="Auto-execution"
            description={
              s.auto_execute_enabled
                ? 'On. Actions the rules allow are sent without approval.'
                : 'Off. A person approves every action.'
            }
            control={gated('auto_execute_enabled', s.auto_execute_enabled)}
          />
          <Row
            title="Kill switch"
            description="Stops all investigations and all outgoing actions at once."
            control={
              <Switch
                aria-label="Kill switch"
                checked={s.kill_switch}
                disabled={update.isPending}
                onCheckedChange={(checked) =>
                  checked
                    ? setKillConfirm(true)
                    : patch({ kill_switch: false }, 'Kill switch is off.')
                }
              />
            }
          />
        </ul>
      </SectionCard>

      <SectionCard
        title="Daily limits"
        description="Automatic actions stop when either limit is reached."
        className="mt-6"
      >
        <form
          className="flex flex-wrap items-start gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submitCaps();
          }}
        >
          <Field
            label="Amount cap (naira)"
            hint={
              s.daily_amount_cap_minor === null
                ? 'No cap'
                : `Now ${formatNaira(s.daily_amount_cap_minor)}`
            }
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                inputMode="numeric"
                className="w-48"
                value={
                  amount ??
                  (s.daily_amount_cap_minor === null ? '' : String(s.daily_amount_cap_minor / 100))
                }
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </Field>
          <Field
            label="Actions per day"
            hint={s.daily_action_limit === null ? 'No limit' : undefined}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                inputMode="numeric"
                className="w-32"
                value={limit ?? (s.daily_action_limit === null ? '' : String(s.daily_action_limit))}
                onChange={(e) => setLimit(e.target.value)}
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="secondary"
            className="mt-5.5 max-md:mt-0"
            loading={update.isPending}
            disabled={amount === null && limit === null}
          >
            Save limits
          </Button>
        </form>
      </SectionCard>

      <EnableDialog
        switchName={enabling}
        adminCount={s.admin_count}
        pending={propose.isPending}
        error={error}
        onCancel={() => setEnabling(null)}
        onConfirm={(reason) => {
          if (!enabling) return;
          propose.mutate(
            { data: { switch: enabling, value: true, reason } },
            {
              onSuccess: () => {
                toast.success(
                  s.admin_count > 1 ? 'Sent to another admin to confirm.' : 'Turned on.',
                );
                setEnabling(null);
                setError(null);
                refresh();
              },
              onError: (c) => setError(messageOf(c, 'The change was not saved.')),
            },
          );
        }}
      />
      <Dialog
        open={killConfirm}
        onOpenChange={setKillConfirm}
        tone="danger"
        size="sm"
        title="Turn on the kill switch?"
        description="New investigations wait and outgoing actions are held. One already running will finish. Nothing is lost: held cases start again when you turn it off."
        actions={
          <>
            <Button variant="ghost" onClick={() => setKillConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              autoFocus
              onClick={() => {
                patch({ kill_switch: true }, 'Kill switch is on.');
                setKillConfirm(false);
              }}
            >
              Stop everything
            </Button>
          </>
        }
      />
    </>
  );
}
