import { useEffect, useState } from 'react';
import { useListApprovals } from '~/api/generated/approvals/approvals';
import {
  useGetCaseType,
  useListCaseTypes,
  useSimulateCaseTypeRules,
} from '~/api/generated/case-types/case-types';
import type { SimulationResult } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { ShadowBadge } from '~/components/actions/action-state';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Dialog } from '~/components/ui/dialog';
import { Field, Textarea } from '~/components/ui/field';
import { Money } from '~/components/ui/money';
import { Spinner } from '~/components/ui/spinner';

export type GatedSwitch = 'auto_resolve_enabled' | 'auto_execute_enabled';

const COPY: Record<GatedSwitch, { title: string; what: string }> = {
  auto_resolve_enabled: {
    title: 'Turn on auto-resolve',
    what: 'Cases the rules mark as auto-resolve will close without a person.',
  },
  auto_execute_enabled: {
    title: 'Turn on auto-execution',
    what: 'Approved-by-rule actions will be sent to the bank without a person approving them.',
  },
};

interface Props {
  switchName: GatedSwitch | null;
  adminCount: number;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

export function EnableDialog({
  switchName,
  adminCount,
  pending,
  error,
  onCancel,
  onConfirm,
}: Props) {
  const open = switchName !== null;
  const caseTypes = useListCaseTypes({ query: { enabled: open } });
  const first = caseTypes.data?.items[0];
  const detail = useGetCaseType(first?.id ?? '', { query: { enabled: open && Boolean(first) } });
  const shadow = useListApprovals(
    { state: 'shadow', page_size: 5 },
    { query: { enabled: open, retry: false } },
  );
  const simulate = useSimulateCaseTypeRules();
  const [replay, setReplay] = useState<SimulationResult | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [reason, setReason] = useState('');
  const { mutate } = simulate;
  const current = detail.data?.current;
  const firstId = first?.id;

  useEffect(() => {
    if (!open) return;
    setReviewed(false);
    setReason('');
    setReplay(null);
    setReplayError(null);
  }, [open]);

  useEffect(() => {
    if (!open || !current || !firstId) return;
    mutate(
      {
        id: firstId,
        data: {
          draft: {
            rules: current.definition.rules ?? [],
            default: current.definition.default ?? {
              disposition: 'needs_review',
              reason: 'no_rule_matched',
            },
          },
        },
      },
      {
        onSuccess: setReplay,
        onError: (caught) =>
          setReplayError(caught instanceof ApiError ? caught.message : 'The replay failed.'),
      },
    );
  }, [open, current, firstId, mutate]);

  const auto = replay?.by_disposition.find((d) => d.disposition === 'auto_resolve')?.after ?? 0;
  const replayReady = replay !== null;
  const shadowDenied = shadow.error instanceof ApiError && shadow.error.status === 403;
  const trimmed = reason.trim();
  const canSubmit = reviewed && trimmed.length >= 10 && replayReady;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      title={switchName ? COPY[switchName].title : ''}
      description={switchName ? COPY[switchName].what : undefined}
      tone="warning"
      size="lg"
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={pending}
            loadingLabel="Sending…"
            disabled={!canSubmit}
            onClick={() => onConfirm(trimmed)}
          >
            {adminCount > 1 ? 'Propose to another admin' : 'Turn on'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5" aria-live="polite">
        {error ? <Banner variant="danger">{error}</Banner> : null}

        <section aria-labelledby="replay-heading">
          <h3 id="replay-heading" className="mb-2 text-h3">
            Replay of recent cases
          </h3>
          {replayError ? (
            <Banner variant="warning">
              {replayError} Do not turn this on until you have seen it.
            </Banner>
          ) : !replayReady ? (
            <p className="flex items-center gap-2 text-small text-text-2">
              <Spinner /> Replaying recent cases under today's rules…
            </p>
          ) : replay.compared === 0 ? (
            <Banner variant="warning">There are no decided cases to replay yet.</Banner>
          ) : (
            <p className="text-small">
              Under today's rules, <strong className="tabular">{auto}</strong> of{' '}
              <strong className="tabular">{replay.compared}</strong> recent cases (
              <span className="tabular">{Math.round((auto / replay.compared) * 100)}%</span>) would
              resolve without a person.
            </p>
          )}
        </section>

        <section aria-labelledby="shadow-heading">
          <h3 id="shadow-heading" className="mb-2 text-h3">
            Shadow log
          </h3>
          {shadow.isPending ? (
            <p className="flex items-center gap-2 text-small text-text-2">
              <Spinner /> Loading the shadow log…
            </p>
          ) : shadowDenied ? (
            <Banner variant="warning">
              Your role cannot read the shadow log. Ask an analyst to review it before you continue.
            </Banner>
          ) : shadow.isError ? (
            <Banner variant="warning">The shadow log could not be loaded.</Banner>
          ) : shadow.data.items.length === 0 ? (
            <p className="text-small text-text-2">Nothing has been recorded in shadow mode yet.</p>
          ) : (
            <>
              <p className="mb-2 text-small text-text-2">
                {shadow.data.total} shadow {shadow.data.total === 1 ? 'action' : 'actions'}{' '}
                recorded. The latest:
              </p>
              <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                {shadow.data.items.map((action) => (
                  <li
                    key={action.id}
                    className="flex flex-wrap items-center gap-3 px-3 py-2 text-small"
                  >
                    <span className="font-medium">{action.action_key.replaceAll('_', ' ')}</span>
                    {action.amount_minor !== null ? <Money minor={action.amount_minor} /> : null}
                    <span className="text-text-3">Case {action.case_id}</span>
                    <ShadowBadge className="ml-auto" />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <label className="flex items-start gap-2 text-small">
          <Checkbox checked={reviewed} onCheckedChange={(checked) => setReviewed(checked)} />
          <span>I have looked at the replay and the shadow log above.</span>
        </label>
        <Field label="Reason" hint="At least 10 characters. It is written to the record.">
          {({ id, describedBy }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        {adminCount > 1 ? (
          <p className="text-small text-text-3">
            A different admin has to confirm this before it takes effect.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
