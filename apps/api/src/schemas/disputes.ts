import { z } from '@hono/zod-openapi';
import {
  AGENT_OUTCOMES,
  AGENT_STEP_KINDS,
  AI_PROFILE_KINDS,
  ANALYST_ACTIONS,
  CHANNELS,
  CLASSIFIED_TYPES,
  CUSTOMER_SEGMENTS,
  DISPUTE_REASON_CODES,
  DISPUTE_STATUSES,
  INVESTIGATION_STATUSES,
  POLICY_DISPOSITIONS,
  POLICY_REASON_CODES,
  RECOMMENDED_ACTIONS,
  RESOLUTION_ACTIONS,
  RESOLVERS,
  RISK_LEVELS,
  TRANSACTION_STATUSES,
  TRANSACTION_TYPES,
} from '@trails/shared';
import { DISPUTE_SORT_FIELDS } from '../db/repos/disputes';
import { listOf, pageOf } from './common';

export const disputeListItemSchema = z
  .object({
    id: z.string(),
    reference: z.string(),
    customer_id: z.string(),
    customer_name: z.string(),
    transaction_id: z.string(),
    reason_code: z.enum(DISPUTE_REASON_CODES),
    amount_minor: z.number().int(),
    status: z.enum(DISPUTE_STATUSES),
    resolved_by: z.enum(RESOLVERS).nullable(),
    classified_type: z.enum(CLASSIFIED_TYPES).nullable(),
    confidence: z.number().nullable(),
    fraud_suspected: z.boolean(),
    policy_disposition: z.enum(POLICY_DISPOSITIONS).nullable(),
    sla_due_at: z.number().int(),
    created_at: z.number().int(),
    updated_at: z.number().int(),
  })
  .openapi('DisputeListItem');

export const disputeSummarySchema = disputeListItemSchema
  .extend({
    customer_notes: z.string().nullable(),
    resolution_action: z.enum(RESOLUTION_ACTIONS).nullable(),
    resolved_at: z.number().int().nullable(),
  })
  .openapi('DisputeSummary');

export const transactionSummarySchema = z
  .object({
    id: z.string(),
    reference: z.string(),
    type: z.enum(TRANSACTION_TYPES),
    channel: z.enum(CHANNELS),
    amount_minor: z.number().int(),
    status: z.enum(TRANSACTION_STATUSES),
    merchant_name: z.string().nullable(),
    counterparty_name: z.string().nullable(),
    city: z.string(),
    ip_country: z.string(),
    created_at: z.number().int(),
  })
  .openapi('TransactionSummary');

export const customerSummarySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    segment: z.enum(CUSTOMER_SEGMENTS),
    home_city: z.string(),
    account_age_days: z.number().int(),
    risk_profile: z.enum(RISK_LEVELS),
  })
  .openapi('CustomerSummary');

export const evidenceItemSchema = z
  .object({ tool_call_id: z.string(), claim: z.string() })
  .openapi('EvidenceItem');

const investigationSummaryShape = z.object({
  id: z.string(),
  attempt: z.number().int(),
  status: z.enum(INVESTIGATION_STATUSES),
  profile: z.string(),
  provider_kind: z.enum(AI_PROFILE_KINDS).nullable(),
  model: z.string(),
  outcome: z.enum(AGENT_OUTCOMES).nullable(),
  confidence: z.number().nullable(),
  risk_level: z.enum(RISK_LEVELS).nullable(),
  fraud_suspected: z.boolean(),
  classified_type: z.enum(CLASSIFIED_TYPES).nullable(),
  recommended_action: z.enum(RECOMMENDED_ACTIONS).nullable(),
  reasoning: z.string().nullable(),
  evidence: z.array(evidenceItemSchema),
  customer_message: z.string().nullable(),
  policy_disposition: z.enum(POLICY_DISPOSITIONS).nullable(),
  policy_reasons: z.array(z.enum(POLICY_REASON_CODES)),
  evidence_valid: z.boolean(),
  steps_count: z.number().int(),
  started_at: z.number().int(),
  finished_at: z.number().int().nullable(),
});

export const investigationSummarySchema = investigationSummaryShape.openapi('InvestigationSummary');

export const analystActionSchema = z
  .object({
    id: z.string(),
    actor_email: z.string(),
    action: z.enum(ANALYST_ACTIONS),
    override_action: z.enum(RESOLUTION_ACTIONS).nullable(),
    reason: z.string().nullable(),
    created_at: z.number().int(),
  })
  .openapi('AnalystAction');

export const disputeDetailSchema = z
  .object({
    dispute: disputeSummarySchema,
    transaction: transactionSummarySchema,
    customer: customerSummarySchema,
    investigation: investigationSummaryShape.nullable(),
    analyst_actions: z.array(analystActionSchema),
  })
  .openapi('DisputeDetail');

export const traceStepSchema = z
  .object({
    id: z.string(),
    seq: z.number().int(),
    kind: z.enum(AGENT_STEP_KINDS),
    tool_name: z.string().nullable(),
    title: z.string(),
    summary: z.string(),
    ok: z.boolean(),
    input: z.unknown(),
    output: z.unknown(),
    latency_ms: z.number().int(),
    prev_hash: z.string(),
    hash: z.string(),
    created_at: z.number().int(),
  })
  .openapi('TraceStep');

export const traceResponseSchema = z
  .object({
    investigation: investigationSummaryShape.nullable(),
    steps: z.array(traceStepSchema),
    done: z.boolean(),
  })
  .openapi('TraceResponse');

const chainVerificationShape = z.object({
  valid: z.boolean(),
  checked: z.number().int(),
  broken_at_seq: z.number().int().optional(),
});

export const chainVerificationSchema = chainVerificationShape.openapi('ChainVerification');

export const caseFileSchema = disputeDetailSchema
  .extend({
    steps: z.array(traceStepSchema),
    chain_verification: chainVerificationShape.nullable(),
    generated_at: z.number().int(),
  })
  .openapi('CaseFile');

export const listDisputesQuerySchema = z.object({
  status: listOf(DISPUTE_STATUSES),
  type: listOf(CLASSIFIED_TYPES),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(DISPUTE_SORT_FIELDS).default('created_at'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const traceQuerySchema = z.object({
  after_seq: z.coerce.number().int().min(0).default(0),
});

export const disputePageSchema = pageOf(disputeListItemSchema, 'DisputePage');

export const createDisputeBodySchema = z
  .object({
    transaction_id: z.string().min(1),
    reason_code: z.enum(DISPUTE_REASON_CODES),
    customer_notes: z.string().trim().max(2000).optional(),
  })
  .openapi('CreateDispute');
