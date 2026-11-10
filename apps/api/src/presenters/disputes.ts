import { POLICY_REASON_CODES, type AiProfileKind } from '@trails/shared';
import { z } from '@hono/zod-openapi';
import type { AnalystActionRow } from '../db/repos/actions';
import type { InvestigationRow } from '../db/repos/investigations';
import type { AgentStepRow } from '../db/repos/steps';
import type { customers, disputes, transactions } from '../db/schema';
import { evidenceItemSchema } from '../schemas/disputes';

type DisputeRow = typeof disputes.$inferSelect;
type TransactionRow = typeof transactions.$inferSelect;
type CustomerRow = typeof customers.$inferSelect;

export interface DisputeListFields {
  id: string;
  transactionId: string;
  transactionReference: string;
  customerId: string;
  customerName: string;
  reasonCode: DisputeRow['reasonCode'];
  amountMinor: number;
  status: DisputeRow['status'];
  classifiedType: DisputeRow['classifiedType'];
  resolvedBy: DisputeRow['resolvedBy'];
  slaDueAt: number;
  createdAt: number;
  updatedAt: number;
  confidence: number | null;
  fraudSuspected: boolean | null;
  policyDisposition: InvestigationRow['policyDisposition'];
}

export function toDisputeListItem(row: DisputeListFields) {
  return {
    id: row.id,
    reference: row.transactionReference,
    customer_id: row.customerId,
    customer_name: row.customerName,
    transaction_id: row.transactionId,
    reason_code: row.reasonCode,
    amount_minor: row.amountMinor,
    status: row.status,
    resolved_by: row.resolvedBy,
    classified_type: row.classifiedType,
    confidence: row.confidence,
    fraud_suspected: row.fraudSuspected ?? false,
    policy_disposition: row.policyDisposition,
    sla_due_at: row.slaDueAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function toDisputeSummary(
  dispute: DisputeRow,
  transaction: TransactionRow,
  customer: CustomerRow,
  investigation: InvestigationRow | undefined,
) {
  return {
    ...toDisputeListItem({
      ...dispute,
      transactionReference: transaction.reference,
      customerName: customer.fullName,
      confidence: investigation?.confidence ?? null,
      fraudSuspected: investigation?.fraudSuspected ?? null,
      policyDisposition: investigation?.policyDisposition ?? null,
    }),
    customer_notes: dispute.customerNotes,
    resolution_action: dispute.resolutionAction,
    resolved_at: dispute.resolvedAt,
  };
}

export function toTransactionSummary(row: TransactionRow, merchantName: string | null) {
  return {
    id: row.id,
    reference: row.reference,
    type: row.type,
    channel: row.channel,
    amount_minor: row.amountMinor,
    status: row.status,
    merchant_name: merchantName,
    counterparty_name: row.counterpartyName,
    city: row.city,
    ip_country: row.ipCountry,
    created_at: row.createdAt,
  };
}

export function toCustomerSummary(row: CustomerRow) {
  return {
    id: row.id,
    name: row.fullName,
    segment: row.segment,
    home_city: row.homeCity,
    account_age_days: row.accountAgeDays,
    risk_profile: row.riskProfile,
  };
}

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const evidenceListSchema = z.array(evidenceItemSchema);
const policyReasonsSchema = z.array(z.enum(POLICY_REASON_CODES));

export function toInvestigationSummary(
  row: InvestigationRow,
  classifiedType: DisputeRow['classifiedType'],
  providerKind: AiProfileKind | null,
) {
  const evidence = evidenceListSchema.safeParse(parseJson(row.evidenceJson));
  const reasons = policyReasonsSchema.safeParse(parseJson(row.policyReasonsJson));
  return {
    id: row.id,
    attempt: row.attempt,
    status: row.status,
    profile: row.profile,
    provider_kind: providerKind,
    model: row.model,
    outcome: row.outcome,
    confidence: row.confidence,
    risk_level: row.riskLevel,
    fraud_suspected: row.fraudSuspected,
    classified_type: classifiedType,
    recommended_action: row.recommendedAction,
    reasoning: row.reasoning,
    evidence: evidence.success ? evidence.data : [],
    customer_message: row.customerMessage,
    policy_disposition: row.policyDisposition,
    policy_reasons: reasons.success ? reasons.data : [],
    evidence_valid: row.evidenceValid,
    steps_count: row.stepsCount,
    started_at: row.startedAt,
    finished_at: row.finishedAt,
  };
}

export function toAnalystAction(row: AnalystActionRow) {
  return {
    id: row.id,
    actor_email: row.actorEmail,
    action: row.action,
    override_action: row.overrideAction,
    reason: row.reason,
    created_at: row.createdAt,
  };
}

function humanize(name: string): string {
  const text = name.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function summarizeModel(output: unknown): string {
  if (output === null || typeof output !== 'object') return '';
  const record = output as { content?: unknown; tool_calls?: unknown };
  if (Array.isArray(record.tool_calls) && record.tool_calls.length > 0) {
    const names = record.tool_calls
      .map((call) => (call as { name?: unknown })?.name)
      .filter((name): name is string => typeof name === 'string')
      .map((name) => humanize(name).toLowerCase());
    return names.length > 0 ? `Requested: ${names.join(', ')}` : '';
  }
  return typeof record.content === 'string' ? record.content.slice(0, 160) : '';
}

function summarize(output: unknown): string {
  if (output === null || typeof output !== 'object') {
    return typeof output === 'string' ? output.slice(0, 160) : '';
  }
  const record = output as Record<string, unknown>;
  if (record.ok === false) return typeof record.error === 'string' ? record.error : 'Tool failed';
  for (const key of ['message', 'content', 'text']) {
    const value = record[key];
    if (typeof value === 'string' && value) return value.slice(0, 160);
  }
  const data = 'data' in record ? record.data : record;
  if (Array.isArray(data)) return `${data.length} ${data.length === 1 ? 'item' : 'items'}`;
  if (data && typeof data === 'object') {
    const count = Object.keys(data).length;
    return `${count} ${count === 1 ? 'field' : 'fields'}`;
  }
  return typeof data === 'string' ? data.slice(0, 160) : '';
}

export function toTraceStep(row: AgentStepRow) {
  const output = parseJson(row.outputJson);
  const ok =
    row.kind === 'tool' && output && typeof output === 'object'
      ? (output as Record<string, unknown>).ok !== false
      : true;
  return {
    id: row.id,
    seq: row.seq,
    kind: row.kind,
    tool_name: row.toolName,
    title: row.toolName
      ? humanize(row.toolName)
      : row.kind === 'model'
        ? 'Model turn'
        : 'System event',
    summary: row.kind === 'model' ? summarizeModel(output) : summarize(output),
    ok,
    input: parseJson(row.inputJson),
    output,
    latency_ms: row.latencyMs,
    prev_hash: row.prevHash,
    hash: row.hash,
    created_at: row.createdAt,
  };
}
