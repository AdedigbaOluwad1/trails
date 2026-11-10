import type { ResolutionAction } from '@trails/shared';
import type { DecisionData } from '~/components/decision-card';
import type { ResolutionData } from '~/components/resolution-block';
import type { TraceStepData } from '~/components/trace/trace-step';
import type { IconKey } from '~/lib/icons';
import { stepDetails } from '~/lib/step-details';
import type { DisputeDetail, TraceStepRow } from '~/api/types';

const TOOL_ICONS: Record<string, IconKey> = {
  get_transaction: 'trace.transaction',
  get_ledger_entries: 'trace.ledger',
  get_settlement_status: 'trace.settlement',
  get_device_and_location: 'trace.device',
  get_customer_profile: 'trace.customer',
  get_customer_history: 'trace.customer',
  get_merchant_info: 'trace.merchant',
  find_related_transactions: 'trace.related',
};

const TOOL_LABELS: Record<string, string> = {
  get_transaction: 'Transaction',
  get_ledger_entries: 'Ledger',
  get_settlement_status: 'Settlement',
  get_device_and_location: 'Device',
  get_customer_profile: 'Profile',
  get_customer_history: 'History',
  get_merchant_info: 'Merchant',
  find_related_transactions: 'Related',
  submit_decision: 'Decision',
};

export function toolIcon(tool: string | null): IconKey {
  return (tool && TOOL_ICONS[tool]) || 'trace.transaction';
}

export function toolLabel(tool: string | null): string {
  return (tool && TOOL_LABELS[tool]) || 'Step';
}

export function toTraceStep(row: TraceStepRow): TraceStepData {
  const kind =
    row.kind === 'model'
      ? 'model'
      : !row.ok
        ? 'error'
        : row.tool_name === 'submit_decision'
          ? 'decision'
          : 'tool';
  return {
    id: row.id,
    kind,
    title:
      row.kind === 'model'
        ? 'Model'
        : row.tool_name === 'submit_decision'
          ? 'Decision submitted'
          : row.title,
    summary: row.summary,
    icon: toolIcon(row.tool_name),
    durationMs: row.kind === 'model' ? undefined : row.latency_ms,
    details: row.kind === 'tool' ? stepDetails(row.output, row.ok) : undefined,
    raw: row.output,
  };
}

export function toDecisionData(detail: DisputeDetail, threshold: number): DecisionData | null {
  const inv = detail.investigation;
  if (
    !inv ||
    inv.status !== 'completed' ||
    !inv.outcome ||
    !inv.classified_type ||
    !inv.recommended_action ||
    !inv.risk_level
  ) {
    return null;
  }
  const finished = inv.finished_at ?? inv.started_at;
  return {
    outcome: inv.outcome,
    action: inv.recommended_action,
    type: inv.classified_type,
    confidence: inv.confidence ?? 0,
    threshold,
    risk: inv.risk_level,
    fraudSuspected: inv.fraud_suspected,
    reasons: inv.policy_reasons,
    model: inv.model,
    providerKind: inv.provider_kind ?? undefined,
    durationSeconds: Math.max(0.1, Math.round(((finished - inv.started_at) / 1000) * 10) / 10),
  };
}

const OUTCOME_COPY: Record<ResolutionAction, string> = {
  reverse_debit: 'Debit reversed. The customer message is ready to send.',
  refund_duplicate: 'Duplicate charge refunded. The customer message is ready to send.',
  none: 'Dispute rejected. The customer is told the transaction stands.',
};

export function toResolution(detail: DisputeDetail): ResolutionData | null {
  const { dispute } = detail;
  if (!dispute.resolved_by || !dispute.resolved_at || !dispute.resolution_action) return null;
  const last = [...detail.analyst_actions]
    .reverse()
    .find((action) => action.action === 'approve' || action.action === 'override');
  return {
    outcome: OUTCOME_COPY[dispute.resolution_action],
    resolvedBy: dispute.resolved_by,
    actor: last?.actor_email,
    at: dispute.resolved_at,
    overridden: last?.action === 'override',
    reason: last?.action === 'override' ? (last.reason ?? undefined) : undefined,
  };
}

export const ACTIONABLE = new Set(['awaiting_review', 'escalated']);

export function approveBlockedReason(detail: DisputeDetail): string | undefined {
  const inv = detail.investigation;
  if (!inv?.recommended_action) return 'There is no recommendation to approve yet.';
  if (
    inv.outcome !== 'reject' &&
    (inv.recommended_action === 'manual_review' || inv.recommended_action === 'none')
  ) {
    return "The agent didn't recommend an action to apply. Override or escalate instead.";
  }
  return undefined;
}
