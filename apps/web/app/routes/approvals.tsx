import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  useApproveAction,
  useListApprovals,
  useRejectAction,
} from '~/api/generated/approvals/approvals';
import type { Action } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { ActionStatePill, ShadowBadge } from '~/components/actions/action-state';
import { PayloadFields } from '~/components/actions/payload-fields';
import { ReasonDialog } from '~/components/ui/reason-dialog';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { Kbd } from '~/components/ui/kbd';
import { Money } from '~/components/ui/money';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonCard } from '~/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { shortId, shortRef } from '~/lib/format';
import { pollEvery } from '~/lib/live-client';
import { usePermissions } from '~/lib/use-permissions';
import { CitedText } from '~/components/case/cited-text';

export function meta() {
  return [{ title: 'Approvals · trails' }];
}

const VIEWS = [
  { value: 'awaiting_approval', label: 'Waiting for you' },
  { value: 'shadow', label: 'Shadow log' },
  { value: 'all', label: 'All' },
] as const;

type ViewKey = (typeof VIEWS)[number]['value'];

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

export function Payload({ action, canSeeRaw }: { action: Action; canSeeRaw: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <h4 className="flex items-center gap-2 text-caption text-text-3">
        Exactly what will be sent
        <span className="font-mono">{shortId(action.payload_hash)}</span>
      </h4>
      <PayloadFields payload={action.payload} currency={action.currency} />
      {canSeeRaw ? (
        <details className="text-small">
          <summary className="cursor-pointer text-text-3">Technical details</summary>
          <pre
            tabIndex={0}
            aria-label="Raw payload that will be sent"
            className="mt-2 max-h-56 overflow-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-code"
          >
            {JSON.stringify(action.payload, null, 2)}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

export default function Approvals() {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find((v) => v.value === params.get('view'))?.value ??
    'awaiting_approval') as ViewKey;
  const list = useListApprovals(
    { state: view, page_size: 50 },
    { query: { refetchInterval: () => pollEvery(15_000) } },
  );
  const approve = useApproveAction();
  const reject = useRejectAction();
  const canSeeRaw = usePermissions().has('cases.view_raw');
  const [approving, setApproving] = useState<Action | null>(null);
  const [rejecting, setRejecting] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => void client.invalidateQueries({ queryKey: ['/api/v1/approvals'] });
  const actionable = (a: Action) => a.state === 'awaiting_approval' && !a.shadow;

  return (
    <>
      <PageHeader
        title="Approvals"
        subtitle="Actions the agent wants to send outside. Nothing leaves until a person approves it."
      />
      <Tabs
        value={view}
        onValueChange={(value) => setParams({ view: value }, { replace: true })}
        className="mb-4"
      >
        <TabsList
          label="Approval views"
          trailing={
            <p className="flex items-center gap-1 text-small text-text-3">
              With a card focused: <Kbd>A</Kbd> approve <Kbd>R</Kbd> reject
            </p>
          }
        >
          {VIEWS.map((v) => (
            <TabsTrigger key={v.value} value={v.value}>
              {v.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {view === 'shadow' ? (
        <Banner variant="info" className="mb-4">
          Shadow actions show what would have been sent. They are recorded, never sent, and cannot
          be approved.
        </Banner>
      ) : null}

      {list.isError ? (
        <ErrorCard
          message={messageOf(list.error, 'Approvals could not be loaded.')}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.isPending ? (
        <SkeletonCard className="h-64" />
      ) : list.data.items.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface shadow-card">
          <EmptyState
            icon="nav.approvals"
            title={view === 'awaiting_approval' ? 'Nothing is waiting for you' : 'Nothing to show'}
            description="New actions appear here as the agent proposes them."
          />
        </div>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.data.items.map((action) => (
            <li
              key={action.id}
              tabIndex={0}
              aria-label={`${action.action_key.replaceAll('_', ' ')} for case ${action.case_ref ?? action.case_id}`}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget || !actionable(action)) return;
                if (event.key.toLowerCase() === 'a') setApproving(action);
                if (event.key.toLowerCase() === 'r') setRejecting(action);
              }}
              className="rounded-lg border border-border bg-surface p-5 shadow-card focus-visible:ring-3 focus-visible:ring-focus/40 focus-visible:outline-none"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <h2 className="text-h3">{action.action_key.replaceAll('_', ' ')}</h2>
                {action.amount_minor !== null ? (
                  <Money
                    minor={action.amount_minor}
                    currency={action.currency}
                    className="text-h3"
                  />
                ) : null}
                <ActionStatePill state={action.state} />
                {action.shadow ? <ShadowBadge /> : null}
                <Link
                  to={`/dashboard/cases/${action.case_id}`}
                  className="text-small text-text-2 hover:underline"
                >
                  Case {action.case_ref ? shortRef(action.case_ref) : action.case_id}
                </Link>
                <RelativeTime at={action.created_at} className="ml-auto text-small text-text-3" />
              </div>
              <p className="mt-3 text-small text-text-2">
                <CitedText
                  text={action.evidence_summary}
                  stepHref={(ref) => `/dashboard/cases/${action.case_id}?step=${ref}`}
                />
              </p>
              <div className="mt-4">
                <Payload action={action} canSeeRaw={canSeeRaw} />
              </div>
              {actionable(action) ? (
                <div className="mt-4 flex gap-2">
                  <Button variant="primary" onClick={() => setApproving(action)}>
                    Approve
                  </Button>
                  <Button variant="secondary" onClick={() => setRejecting(action)}>
                    Reject
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={approving !== null}
        onOpenChange={(open) => {
          if (!open) {
            setApproving(null);
            setError(null);
          }
        }}
        title="Approve this action"
        description="It will be sent exactly as shown."
        size="lg"
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setApproving(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              autoFocus
              loading={approve.isPending}
              loadingLabel="Approving…"
              onClick={() => {
                if (!approving) return;
                approve.mutate(
                  { id: approving.id, data: {} },
                  {
                    onSuccess: () => {
                      toast.success('Approved.');
                      setApproving(null);
                      refresh();
                    },
                    onError: (c) => {
                      setError(messageOf(c, 'The action could not be approved.'));
                      refresh();
                    },
                  },
                );
              }}
            >
              Approve and send
            </Button>
          </>
        }
      >
        {approving ? (
          <div className="flex flex-col gap-4">
            {error ? <Banner variant="danger">{error}</Banner> : null}
            <SectionCard title={approving.action_key.replaceAll('_', ' ')}>
              <div className="flex flex-col gap-3">
                {approving.amount_minor !== null ? (
                  <Money
                    minor={approving.amount_minor}
                    currency={approving.currency}
                    className="text-h2"
                  />
                ) : null}
                <p className="text-small text-text-2">
                  <CitedText
                    text={approving.evidence_summary}
                    stepHref={(ref) => `/dashboard/cases/${approving.case_id}?step=${ref}`}
                  />
                </p>
                <Payload action={approving} canSeeRaw={canSeeRaw} />
              </div>
            </SectionCard>
          </div>
        ) : null}
      </Dialog>

      <ReasonDialog
        open={rejecting !== null}
        title="Reject this action"
        description="Nothing will be sent. Say why, so the next person can see it."
        confirmLabel="Reject"
        tone="danger"
        pending={reject.isPending}
        error={error}
        onCancel={() => {
          setRejecting(null);
          setError(null);
        }}
        onConfirm={(reason) => {
          if (!rejecting) return;
          reject.mutate(
            { id: rejecting.id, data: { reason } },
            {
              onSuccess: () => {
                toast.success('Rejected.');
                setRejecting(null);
                setError(null);
                refresh();
              },
              onError: (c) => {
                setError(messageOf(c, 'The action could not be rejected.'));
                refresh();
              },
            },
          );
        }}
      />
    </>
  );
}
