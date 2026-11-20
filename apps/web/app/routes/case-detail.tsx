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
import type { CaseDetail, CaseTrace, CaseTraceStep, VerifiedEvidence } from '~/api/generated/model';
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
import { formatDurationMs, shortRef } from '~/lib/format';
import { formatFact, humanize } from '~/lib/fact-format';
import { POLICY_REASON_SENTENCES } from '~/lib/labels';
import { FactList } from '~/components/case/fact-list';
import { MoneyTimeline } from '~/components/case/money-timeline';
import { InquiryPanel } from '~/components/case/inquiry-panel';
import { ReplyActions } from '~/components/case/reply-actions';
import { Kbd } from '~/components/ui/kbd';
import { usePermissions } from '~/lib/use-permissions';
import { useLiveChannel } from '~/lib/live-client';
import { inertText } from '~/lib/model-text';

export function meta() {
  return [{ title: 'Case · trails' }];
}

const IN_FLIGHT = new Set(['approved', 'sent', 'retrying']);

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

type TraceData = CaseTrace;
type TraceStepData = CaseTraceStep;

interface TraceQuery {
  data: CaseTrace | undefined;
  isError: boolean;
  isPending: boolean;
  error: unknown;
  refetch: () => unknown;
}

function factFor(trace: TraceData | undefined, stepRef: string, path: string) {
  const step = trace?.steps.find((s) => s.step_ref === stepRef);
  return { step, fact: step?.facts?.find((f) => f.path === path) };
}

function EvidenceRow({
  item,
  trace,
  onOpenStep,
}: {
  item: VerifiedEvidence;
  trace: TraceData | undefined;
  onOpenStep: (stepRef: string) => void;
}) {
  const { step, fact } = factFor(trace, item.step_id, item.path);
  return (
    <li
      className={cn(
        'rounded-md border p-3 text-small',
        item.verified ? 'border-border' : 'border-danger/40 bg-danger-soft',
      )}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium text-text">
          {fact?.label ?? 'A field the tool does not describe'}
        </span>
        {fact && trace ? (
          <span className="text-text">{formatFact(fact, trace.currency)}</span>
        ) : null}
        <span className={cn('ml-auto font-medium', item.verified ? 'text-success' : 'text-danger')}>
          {item.verified ? 'Verified against the stored result' : 'Could not be verified'}
        </span>
      </div>
      <p className="mt-1 text-text-2">{inertText(item.supports)}</p>
      {item.quote ? <p className="mt-1 text-text-3">Quoted: “{item.quote}”</p> : null}
      {item.problem ? <p className="mt-1 text-danger">{item.problem}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-caption text-text-3">
        <span>
          From {step?.tool ? <span className="font-mono">{step.tool}</span> : 'a tool result'}, step{' '}
          {item.step_id}
        </span>
        {step ? (
          <Button size="sm" variant="ghost" onClick={() => onOpenStep(item.step_id)}>
            View step
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function stepTitle(step: TraceStepData) {
  if (step.kind === 'tool_result') return 'Looked up';
  if (step.kind === 'model') return 'Agent turn';
  if (step.kind === 'system') return 'Investigation set up';
  return humanize(step.kind);
}

function Trace({ trace, canSeeRaw }: { trace: TraceQuery; canSeeRaw: boolean }) {
  if (trace.isError) {
    return (
      <ErrorCard
        message={messageOf(trace.error, 'The trace could not be loaded.')}
        onRetry={() => void trace.refetch()}
      />
    );
  }
  if (trace.isPending || !trace.data) return <SkeletonCard className="h-48" />;
  if (trace.data.steps.length === 0)
    return <p className="text-small text-text-2">No steps were recorded.</p>;
  const { currency } = trace.data;
  return (
    <ol className="flex flex-col gap-2">
      {trace.data.steps.map((step) => (
        <li
          key={step.ws_seq}
          id={step.step_ref ? `trace-${step.step_ref}` : undefined}
          tabIndex={step.step_ref ? -1 : undefined}
          className="rounded-md border border-border p-3 text-small outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="tabular w-10 text-text-3">#{step.seq ?? step.ws_seq}</span>
            <span className="font-medium">{stepTitle(step)}</span>
            {step.tool ? <span className="font-mono text-code">{step.tool}</span> : null}
            {step.step_ref ? (
              <span className="text-caption text-text-3">{step.step_ref}</span>
            ) : null}
            <span className="tabular ml-auto text-text-3">{formatDurationMs(step.latency_ms)}</span>
          </div>
          <p className={cn('mt-2', step.tool_ok === false ? 'text-danger' : 'text-text')}>
            {step.sentence}
          </p>
          {step.kind === 'tool_result' &&
          step.tool_ok !== false &&
          (step.facts ?? []).length > 0 ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-caption text-text-3">
                Everything it returned
              </summary>
              <FactList facts={step.facts ?? []} currency={currency} className="mt-2" />
            </details>
          ) : null}
          {canSeeRaw && (step.input !== null || step.output !== null) ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-caption text-text-3">
                Technical details
              </summary>
              <div className="mt-2 grid grid-cols-2 gap-3 max-md:grid-cols-1">
                {(
                  [
                    ['Input', step.input],
                    ['Output', step.output],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <h4 className="mb-1 text-caption text-text-3">{label}</h4>
                    <pre className="max-h-48 overflow-auto rounded-md bg-surface-2 p-2 font-mono text-code">
                      {value === null ? 'None' : JSON.stringify(value, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function intakeValue(value: unknown): string {
  if (value === null || value === undefined) return 'Not given';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${humanize(k)}: ${intakeValue(v)}`)
      .join(', ');
  }
  return String(value);
}

function FullCase({ view }: { view: CaseDetail }) {
  const client = useQueryClient();
  const permissions = usePermissions();
  const override = useOverrideCaseDecision();
  const escalate = useEscalateCase();
  const retry = useRetryCaseInvestigation();
  const ledger = useGetLedgerStatus({ query: { enabled: permissions.has('ledger.view') } });
  const [dialog, setDialog] = useState<'override' | 'escalate' | null>(null);
  const [tab, setTab] = useState('decision');
  const trace = useGetCaseTrace(view.id);
  const openStep = useCallback((stepRef: string) => {
    setTab('trace');
    window.requestAnimationFrame(() => {
      const target = document.getElementById(`trace-${stepRef}`);
      target?.scrollIntoView({ block: 'center' });
      target?.focus();
    });
  }, []);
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
        title={view.external_ref ? shortRef(view.external_ref) : view.id}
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
        <StatusPill
          status={view.state}
          resolvedBy={view.resolved_by ?? undefined}
          approval={
            view.investigation?.disposition !== 'auto_resolve'
              ? undefined
              : view.actions.some((action) => action.state === 'awaiting_approval')
                ? 'waiting'
                : view.actions.some((action) => IN_FLIGHT.has(action.state))
                  ? 'applying'
                  : undefined
          }
        />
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

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Case sections">
          <TabsTrigger value="decision">Decision</TabsTrigger>
          <TabsTrigger value="actions">Actions ({view.actions.length})</TabsTrigger>
          <TabsTrigger value="intake">Intake</TabsTrigger>
          <TabsTrigger value="trace">Trace</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
        </TabsList>

        <TabsContent value="decision" className="mt-6 flex flex-col gap-6">
          {trace.data && trace.data.timeline.hops.length > 0 ? (
            <SectionCard title="Where the money went">
              <MoneyTimeline timeline={trace.data.timeline} onOpenStep={openStep} />
            </SectionCard>
          ) : null}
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
                          'inline-flex items-center rounded-full px-3 py-1.5 text-caption',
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
                      <span className="flex items-center gap-1.5 rounded-full bg-warning-soft px-3 py-1.5 text-caption text-warning">
                        <AppIcon name="trace.customer" size={16} />
                        Human decision required
                      </span>
                    ) : null}
                    {view.sensitive ? (
                      <span className="flex items-center gap-1.5 rounded-full bg-danger-soft px-3 py-1.5 text-caption text-danger">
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
                        .map(
                          (r) =>
                            POLICY_REASON_SENTENCES[r as keyof typeof POLICY_REASON_SENTENCES] ??
                            `${humanize(r)}.`,
                        )
                        .join(' ')}
                    </p>
                  ) : null}
                  {decision.flags.length > 0 ? (
                    <p className="text-text-2">Flags: {decision.flags.join(', ')}</p>
                  ) : null}
                  {decision.message_to_requester ? (
                    <div className="flex flex-col gap-3">
                      <blockquote className="border-l-4 border-border-strong pl-4 text-text-2">
                        {inertText(decision.message_to_requester)}
                      </blockquote>
                      <ReplyActions text={inertText(decision.message_to_requester)} />
                    </div>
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
                      <EvidenceRow
                        key={`${item.step_id}-${item.path}-${i}`}
                        item={item}
                        trace={trace.data}
                        onOpenStep={openStep}
                      />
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
                    {action.inquiry ? (
                      <InquiryPanel
                        action={action}
                        caseId={view.id}
                        canAnswer={permissions.has('actions.decide')}
                      />
                    ) : null}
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
                    ) : (
                      intakeValue(value)
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </SectionCard>
        </TabsContent>

        <TabsContent value="trace" className="mt-6">
          <SectionCard title="Trace" description="Every step the agent took, in order.">
            <Trace trace={trace} canSeeRaw={permissions.has('cases.view_raw')} />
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
