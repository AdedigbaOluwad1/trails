import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getGetCaseQueryKey,
  useEscalateCase,
  useGetCase,
  useGetCaseTrace,
  useOverrideCaseDecision,
  useRetryCaseInvestigation,
} from '~/api/generated/cases/cases';
import { useGetLedgerStatus } from '~/api/generated/ledger/ledger';
import type { CaseDetail, VerifiedEvidence } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { ActionStatePill, ShadowBadge } from '~/components/actions/action-state';
import { AppIcon } from '~/components/app-icon';
import { NoteForm, NotesList } from '~/components/case/notes';
import { RevealValue } from '~/components/case/reveal-value';
import { ReasonDialog } from '~/components/ui/reason-dialog';
import { SupportCaseView } from '~/components/case/support-view';
import { Banner } from '~/components/ui/banner';
import { Button, buttonStyles } from '~/components/ui/button';
import { ErrorCard } from '~/components/ui/error-card';
import { Field } from '~/components/ui/field';
import { Select } from '~/components/ui/select';
import { Money } from '~/components/ui/money';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonCard } from '~/components/ui/skeleton';
import { StatusPill } from '~/components/ui/status-pill';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { cn } from '~/lib/cn';
import { useCaseShortcuts, type CaseShortcut } from '~/lib/case-shortcuts';
import { shortId } from '~/lib/format';
import { Kbd } from '~/components/ui/kbd';
import { usePermissions } from '~/lib/use-permissions';
import { useLiveChannel } from '~/lib/live-client';
import { inertText } from '~/lib/model-text';

export function meta() {
  return [{ title: 'Case · trails' }];
}

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function EvidenceRow({ item }: { item: VerifiedEvidence }) {
  return (
    <li
      className={cn(
        'rounded-md border p-3 text-small',
        item.verified ? 'border-border' : 'border-danger/40 bg-danger-soft',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-code">{item.path}</span>
        <span className="text-text-3">step {item.step_id}</span>
        <span className={cn('font-medium', item.verified ? 'text-success' : 'text-danger')}>
          {item.verified ? 'Verified against the stored result' : 'Could not be verified'}
        </span>
      </div>
      <p className="mt-1 text-text-2">{inertText(item.supports)}</p>
      {item.quote ? <p className="mt-1 text-text-3">Quoted: “{item.quote}”</p> : null}
      {item.verified && item.value !== null ? (
        <p className="mt-1 text-text-3">Stored value: {item.value}</p>
      ) : null}
      {item.problem ? <p className="mt-1 text-danger">{item.problem}</p> : null}
    </li>
  );
}

function Trace({ caseId }: { caseId: string }) {
  const trace = useGetCaseTrace(caseId);
  if (trace.isError) {
    return (
      <ErrorCard
        message={messageOf(trace.error, 'The trace could not be loaded.')}
        onRetry={() => void trace.refetch()}
      />
    );
  }
  if (trace.isPending) return <SkeletonCard className="h-48" />;
  if (trace.data.steps.length === 0)
    return <p className="text-small text-text-2">No steps were recorded.</p>;
  return (
    <ol className="flex flex-col gap-2">
      {trace.data.steps.map((step) => (
        <li key={step.ws_seq} className="rounded-md border border-border p-3 text-small">
          <details>
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1">
              <span className="tabular w-10 text-text-3">#{step.seq ?? step.ws_seq}</span>
              <span className="font-medium">{step.kind.replaceAll('_', ' ')}</span>
              {step.tool ? <span className="font-mono text-code">{step.tool}</span> : null}
              <span className="tabular text-text-3">{step.latency_ms} ms</span>
              <span className="font-mono text-code text-text-3">{shortId(step.hash)}</span>
            </summary>
            <div className="mt-3 grid grid-cols-2 gap-3 max-md:grid-cols-1">
              {[
                ['Input', step.input],
                ['Output', step.output],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <h4 className="mb-1 text-caption text-text-3">{String(label)}</h4>
                  <pre className="max-h-48 overflow-auto rounded-md bg-surface-2 p-2 font-mono text-code">
                    {value === null ? 'None' : JSON.stringify(value, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}

function FullCase({ view }: { view: CaseDetail }) {
  const client = useQueryClient();
  const permissions = usePermissions();
  const override = useOverrideCaseDecision();
  const escalate = useEscalateCase();
  const retry = useRetryCaseInvestigation();
  const ledger = useGetLedgerStatus({ query: { enabled: permissions.has('ledger.view') } });
  const [dialog, setDialog] = useState<'override' | 'escalate' | null>(null);
  const [outcome, setOutcome] = useState('');
  const [error, setError] = useState<string | null>(null);

  const investigation = view.investigation;
  const decision = investigation?.decision ?? null;
  const done = () => {
    void client.invalidateQueries({ queryKey: getGetCaseQueryKey(view.id) });
    setDialog(null);
    setOutcome('');
    setError(null);
  };
  const outcomeValid = view.outcomes.some((option) => option.key === outcome);
  const navigate = useNavigate();
  const canOverride = permissions.has('decisions.override') && decision !== null;
  const canEscalate = permissions.has('cases.escalate');
  const canApprove =
    permissions.has('actions.decide') &&
    view.actions.some((action) => action.state === 'awaiting_approval');
  const onShortcut = useCallback(
    (shortcut: CaseShortcut) => {
      if (shortcut === 'override') setDialog('override');
      else if (shortcut === 'escalate') setDialog('escalate');
      else navigate('/dashboard/approvals');
    },
    [navigate],
  );
  useCaseShortcuts(
    { approve: canApprove, override: canOverride, escalate: canEscalate },
    onShortcut,
  );

  return (
    <>
      <PageHeader
        back={{ to: '/dashboard/cases', label: 'Back to cases' }}
        title={view.external_ref ?? view.id}
        subtitle={
          view.case_type_version === null
            ? view.case_type_name
            : `${view.case_type_name} · v${view.case_type_version}`
        }
        actions={
          <>
            {permissions.has('cases.escalate') && view.state === 'failed' ? (
              <Button
                variant="secondary"
                loading={retry.isPending}
                loadingLabel="Retrying…"
                onClick={() =>
                  retry.mutate(
                    { id: view.id },
                    {
                      onSuccess: () => {
                        void client.invalidateQueries({ queryKey: getGetCaseQueryKey(view.id) });
                        toast.success('The case is queued for another attempt.');
                      },
                      onError: (c) => toast.error(messageOf(c, 'The case could not be retried.')),
                    },
                  )
                }
              >
                Retry investigation
              </Button>
            ) : null}
            {permissions.has('cases.escalate') ? (
              <Button
                variant="secondary"
                aria-keyshortcuts="E"
                onClick={() => setDialog('escalate')}
              >
                Escalate <Kbd>E</Kbd>
              </Button>
            ) : null}
            {permissions.has('decisions.override') ? (
              <Button
                variant="primary"
                aria-keyshortcuts="O"
                onClick={() => setDialog('override')}
                disabled={!decision}
              >
                Override decision <Kbd>O</Kbd>
              </Button>
            ) : null}
          </>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-small text-text-2">
        <StatusPill status={view.state} resolvedBy={view.resolved_by ?? undefined} />
        {view.amount_minor !== null ? (
          <Money minor={view.amount_minor} currency={view.currency} className="text-text" />
        ) : null}
        <span>
          Due <RelativeTime at={view.due_at} />
        </span>
        <span className="tabular">{view.ledger_entry_count} ledger entries</span>
      </div>

      {ledger.data?.last_verification_ok === false ? (
        <Banner
          variant="danger"
          title="The ledger failed verification"
          className="mb-6"
          action={
            <Link
              to="/dashboard/ledger"
              className={buttonStyles({ variant: 'secondary', size: 'sm' })}
            >
              See what broke
            </Link>
          }
        >
          This case's record cannot be treated as clean until the break is explained.
        </Banner>
      ) : null}
      {decision && investigation && !investigation.evidence_valid ? (
        <Banner variant="warning" title="Some evidence could not be verified" className="mb-6">
          This decision cannot resolve the case on its own. A person has to look at it.
        </Banner>
      ) : null}
      {investigation?.status === 'failed' ? (
        <Banner variant="danger" title="The investigation failed" className="mb-6">
          {investigation.error ?? 'No reason was recorded.'}
        </Banner>
      ) : null}

      <Tabs defaultValue="decision">
        <TabsList label="Case sections">
          <TabsTrigger value="decision">Decision</TabsTrigger>
          <TabsTrigger value="actions">Actions ({view.actions.length})</TabsTrigger>
          <TabsTrigger value="intake">Intake</TabsTrigger>
          <TabsTrigger value="trace">Trace</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
        </TabsList>

        <TabsContent value="decision" className="mt-6 flex flex-col gap-6">
          {decision ? (
            <>
              <SectionCard title="Decision">
                <div className="flex flex-col gap-3 text-small">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="text-h3">{decision.outcome.replaceAll('_', ' ')}</span>
                    <span className="tabular text-text-2">
                      {Math.round(decision.confidence * 100)}% confident
                    </span>
                    {investigation?.disposition ? (
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-caption',
                          investigation.disposition === 'auto_resolve'
                            ? 'bg-success-soft text-success'
                            : 'bg-warning-soft text-warning',
                        )}
                      >
                        {investigation.disposition === 'auto_resolve'
                          ? 'Resolves automatically'
                          : 'Needs a person'}
                      </span>
                    ) : null}
                    {investigation?.disposition_reasons.includes('adverse_requires_human') ? (
                      <span className="flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-0.5 text-caption text-warning">
                        <AppIcon name="trace.customer" size={16} />
                        Human decision required
                      </span>
                    ) : null}
                    {view.sensitive ? (
                      <span className="flex items-center gap-1 rounded-full bg-danger-soft px-2.5 py-0.5 text-caption text-danger">
                        <AppIcon name="common.shield_alert" size={16} />
                        Compliance review. Never share the reason with the customer
                      </span>
                    ) : null}
                  </div>
                  <p>{inertText(decision.summary)}</p>
                  {investigation && investigation.disposition_reasons.length > 0 ? (
                    <p className="text-text-2">
                      Why:{' '}
                      {investigation.disposition_reasons
                        .map((r) => r.replaceAll('_', ' '))
                        .join(', ')}
                      .
                    </p>
                  ) : null}
                  {decision.flags.length > 0 ? (
                    <p className="text-text-2">Flags: {decision.flags.join(', ')}</p>
                  ) : null}
                  {decision.message_to_requester ? (
                    <blockquote className="border-l-4 border-border-strong pl-4 text-text-2">
                      {inertText(decision.message_to_requester)}
                    </blockquote>
                  ) : null}
                </div>
              </SectionCard>
              <SectionCard
                title="Evidence"
                description="Each claim is checked against the stored tool result."
              >
                {investigation && investigation.evidence.length > 0 ? (
                  <ul className="flex flex-col gap-3">
                    {investigation.evidence.map((item, i) => (
                      <EvidenceRow key={`${item.step_id}-${item.path}-${i}`} item={item} />
                    ))}
                  </ul>
                ) : (
                  <p className="text-small text-text-2">The decision cites no evidence.</p>
                )}
              </SectionCard>
            </>
          ) : (
            <SectionCard title="Decision">
              <p className="text-small text-text-2">
                {view.state === 'queued' || view.state === 'investigating'
                  ? 'The agent is still working on this case.'
                  : 'There is no decision for this case.'}
              </p>
            </SectionCard>
          )}
        </TabsContent>

        <TabsContent value="actions" className="mt-6">
          <SectionCard title="Actions" description="What the decision set in motion.">
            {view.actions.length === 0 ? (
              <p className="text-small text-text-2">No action was proposed for this case.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {view.actions.map((action) => (
                  <li
                    key={action.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-small"
                  >
                    <span className="font-medium">{action.action_key.replaceAll('_', ' ')}</span>
                    {action.amount_minor !== null ? (
                      <Money minor={action.amount_minor} currency={action.currency} />
                    ) : null}
                    <ActionStatePill state={action.state} />
                    {action.shadow ? <ShadowBadge /> : null}
                    {permissions.has('actions.decide') && action.state === 'awaiting_approval' ? (
                      <Link
                        to="/dashboard/approvals"
                        className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                      >
                        Open in approvals <Kbd>A</Kbd>
                      </Link>
                    ) : null}
                    <RelativeTime at={action.updated_at} className="ml-auto text-text-3" />
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </TabsContent>

        <TabsContent value="intake" className="mt-6">
          <SectionCard title="Intake">
            <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2 text-small">
              {Object.entries(view.intake).map(([key, value]) => (
                <div key={key} className="contents">
                  <dt className="text-text-3">{key.replaceAll('_', ' ')}</dt>
                  <dd>
                    {view.masked_fields.includes(key) && permissions.has('values.reveal') ? (
                      <RevealValue
                        caseId={view.id}
                        field={key}
                        masked={String(value)}
                        label={key.replaceAll('_', ' ')}
                      />
                    ) : typeof value === 'object' ? (
                      JSON.stringify(value)
                    ) : (
                      String(value)
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </SectionCard>
        </TabsContent>

        <TabsContent value="trace" className="mt-6">
          <SectionCard title="Trace" description="Every step the agent took, in order.">
            <Trace caseId={view.id} />
          </SectionCard>
        </TabsContent>

        <TabsContent value="notes" className="mt-6">
          <div className="flex flex-col gap-6">
            <SectionCard title="Notes" description="Newest first.">
              <NotesList notes={view.notes} />
            </SectionCard>
            <SectionCard title="Add a note">
              <NoteForm caseId={view.id} />
            </SectionCard>
          </div>
        </TabsContent>
      </Tabs>

      <ReasonDialog
        open={dialog === 'override'}
        title="Override the decision"
        description="You are replacing the agent's outcome. Your reason is written to the record."
        confirmLabel="Override"
        pending={override.isPending}
        error={error}
        extraValid={outcomeValid}
        extra={
          <Field label="New outcome">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                className="w-full"
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
              >
                <option value="">Choose an outcome</option>
                {view.outcomes.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        }
        onCancel={() => {
          setDialog(null);
          setError(null);
        }}
        onConfirm={(reason) =>
          override.mutate(
            { id: view.id, data: { outcome, reason } },
            {
              onSuccess: () => {
                toast.success('Decision overridden.');
                done();
              },
              onError: (c) => setError(messageOf(c, 'The override failed.')),
            },
          )
        }
      />
      <ReasonDialog
        open={dialog === 'escalate'}
        title="Escalate this case"
        description="It moves to the escalated queue for a senior reviewer."
        confirmLabel="Escalate"
        tone="warning"
        pending={escalate.isPending}
        error={error}
        onCancel={() => {
          setDialog(null);
          setError(null);
        }}
        onConfirm={(reason) =>
          escalate.mutate(
            { id: view.id, data: { reason } },
            {
              onSuccess: () => {
                toast.success('Case escalated.');
                done();
              },
              onError: (c) => setError(messageOf(c, 'The case could not be escalated.')),
            },
          )
        }
      />
    </>
  );
}

export default function CaseDetailRoute() {
  const { id = '' } = useParams();
  const caseQuery = useGetCase(id);
  useLiveChannel(id ? `case:${id}` : null);

  if (caseQuery.isError) {
    const notFound = caseQuery.error instanceof ApiError && caseQuery.error.status === 404;
    return (
      <ErrorCard
        title={notFound ? 'Case not found' : 'This case did not load'}
        message={messageOf(caseQuery.error, 'Try again.')}
        onRetry={notFound ? undefined : () => void caseQuery.refetch()}
        retrying={caseQuery.isFetching}
        action={
          <Link to="/dashboard/cases" className={buttonStyles({ variant: 'secondary' })}>
            Back to cases
          </Link>
        }
      />
    );
  }
  if (caseQuery.isPending) return <SkeletonCard className="h-96" />;
  return caseQuery.data.view === 'support' ? (
    <SupportCaseView view={caseQuery.data} />
  ) : (
    <FullCase view={caseQuery.data} />
  );
}
