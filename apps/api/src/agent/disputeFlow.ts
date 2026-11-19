import type {
  AgentOutcome,
  ClassifiedType,
  Currency,
  PolicyDisposition,
  PolicyReasonCode,
  RecommendedAction,
} from '@trails/shared';
import type { ConfigValues } from '../config/keys';
import { createDemoBank, createDemoFetch } from '../demoBank/app';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getCaseTypeByKey } from '../db/repos/caseTypes';
import { decideDisposition, outcomeGuardrailFlags, type GuardrailCode } from '../rules/decide';
import { matchesExpression } from '../rules/evaluate';
import { buildFacts } from '../rules/facts';
import { fxRateMissing } from '../rules/fx';
import type { Rule } from '../rules/types';
import { recordToolCall } from '../health/record';
import { importPack } from '../services/packs';
import { pinCaseTypeForInvestigation } from '../services/caseTypes';
import { buildDecisionSpec, type GeneratedDecision } from './caseTypeDecision';
import { composeSystemPrompt, composeUserMessage, type CaseTypeDefinitionData } from './composer';
import type { EvidenceCheck, EvidenceStep } from './evidence';
import { createGatewayRuntime, resolveCaseTools } from './gatewayRuntime';

export const DISPUTE_CASE_TYPE_KEY = 'failed-withdrawal';

interface OutcomeMeaning {
  classified: ClassifiedType;
  agent: AgentOutcome;
  action: RecommendedAction;
}

export const OUTCOME_MEANING: Record<string, OutcomeMeaning> = {
  reverse_debit: {
    classified: 'failed_transfer_debit',
    agent: 'auto_resolve',
    action: 'reverse_debit',
  },
  refund_duplicate: {
    classified: 'duplicate_charge',
    agent: 'auto_resolve',
    action: 'refund_duplicate',
  },
  escalate_unauthorised: {
    classified: 'unauthorised_payment',
    agent: 'escalate',
    action: 'manual_review',
  },
  escalate_non_delivery: {
    classified: 'merchant_non_delivery',
    agent: 'escalate',
    action: 'manual_review',
  },
  reject_legitimate: { classified: 'legitimate_transaction', agent: 'reject', action: 'none' },
  manual_review: { classified: 'unknown', agent: 'escalate', action: 'manual_review' },
};

export function meaningOf(outcome: string): OutcomeMeaning {
  return OUTCOME_MEANING[outcome] ?? OUTCOME_MEANING.manual_review!;
}

const GUARDRAIL_REASON: Record<GuardrailCode, PolicyReasonCode> = {
  invalid_evidence: 'evidence_validation_failed',
  outcome_not_auto_eligible: 'type_not_auto_eligible',
  adverse_outcome: 'adverse_requires_human',
  recommend_only_workspace: 'recommend_only_mode',
  shadow_workspace: 'recommend_only_mode',
  required_tool_red: 'execution_blocked',
  fx_rate_missing: 'fx_rate_missing',
  sensitive_hold: 'compliance_review',
};

const KNOWN_REASONS: ReadonlySet<string> = new Set<PolicyReasonCode>([
  'fraud_suspected',
  'review_type',
  'above_value_cap',
  'rejection_needs_confirmation',
  'agent_escalated',
  'low_confidence',
  'type_not_auto_eligible',
  'insufficient_evidence',
]);

export function rulesWithConfig(rules: readonly Rule[], values: ConfigValues): Rule[] {
  const autoTypes = new Set<string>(values['policy.auto_types']);
  const reviewTypes = new Set<string>(values['policy.review_types']);
  const autoOutcomes = Object.entries(OUTCOME_MEANING)
    .filter(
      ([, m]) =>
        m.agent === 'auto_resolve' && autoTypes.has(m.classified) && !reviewTypes.has(m.classified),
    )
    .map(([key]) => key);

  return rules.map((rule) => {
    switch (rule.id) {
      case 'above_value_cap':
        return {
          ...rule,
          when: { fact: 'case.amount_base_minor', gt: values['policy.value_cap_minor'] },
        };
      case 'low_confidence':
        return {
          ...rule,
          when: { fact: 'decision.confidence', lt: values['policy.confidence_threshold'] },
        };
      case 'thin_evidence':
        return {
          ...rule,
          when: { fact: 'evidence.count', lt: values['policy.min_evidence_for_auto'] },
        };
      case 'confident_fix': {
        const named = 'in' in rule.when ? (rule.when.in as unknown[]) : [];
        if (named.some((name) => typeof name === 'string' && !(name in OUTCOME_MEANING))) {
          return rule;
        }
        return {
          ...rule,
          when:
            autoOutcomes.length > 0
              ? { fact: 'decision.outcome', in: autoOutcomes }
              : { fact: 'decision.outcome', eq: '__none__' },
        };
      }
      default:
        return rule;
    }
  });
}

export interface DisputeInvestigationInput {
  db: Db;
  scope: Scope;
  disputeId: string;
  dispute: {
    transactionId: string;
    customerId: string;
    reasonCode: string;
    amountMinor: number;
    customerNotes: string | null;
  };
  maxSteps: number;
  masterKey: string | undefined;
  fetch?: typeof fetch;
  now: () => number;
}

export interface PreparedInvestigation {
  definition: CaseTypeDefinitionData;
  caseTypeVersionId: string;
  pinnedToolVersions: Record<string, string>;
  systemPrompt: string;
  userMessage: string;
  tools: ReturnType<typeof createGatewayRuntime>;
  decision: ReturnType<typeof buildDecisionSpec>;
  facts: Record<string, unknown>;
}

export async function prepareDisputeInvestigation(
  input: DisputeInvestigationInput,
): Promise<PreparedInvestigation> {
  const { db, scope } = input;
  let caseType = await getCaseTypeByKey(db, scope, DISPUTE_CASE_TYPE_KEY);
  if (!caseType?.currentVersionId) {
    await importPack({ db, scope, actor: 'system', now: input.now }, DISPUTE_CASE_TYPE_KEY, {});
    caseType = await getCaseTypeByKey(db, scope, DISPUTE_CASE_TYPE_KEY);
  }
  const pinned = await pinCaseTypeForInvestigation({ db, scope }, caseType!.currentVersionId!);
  const { resolved } = await resolveCaseTools(db, scope, Object.keys(pinned.toolVersions));

  const facts = {
    transaction_id: input.dispute.transactionId,
    customer_id: input.dispute.customerId,
    amount_minor: input.dispute.amountMinor,
    reason_code: input.dispute.reasonCode,
    customer_notes: input.dispute.customerNotes,
  };
  const bank = createDemoBank({ db, scope, now: input.now });
  const gatewayFetch = createDemoFetch(bank, input.fetch ?? fetch);

  return {
    definition: pinned.definition,
    caseTypeVersionId: pinned.caseTypeVersionId,
    pinnedToolVersions: pinned.toolVersions,
    systemPrompt: composeSystemPrompt(pinned.definition, { maxSteps: input.maxSteps }),
    userMessage: composeUserMessage(pinned.definition, input.disputeId, facts),
    tools: createGatewayRuntime({
      gateway: {
        db,
        scope,
        masterKey: input.masterKey,
        fetch: gatewayFetch,
        now: input.now,
      },
      tools: resolved,
      facts,
      onCall: async (record, timeoutMs) => {
        await recordToolCall({ db, scope, now: input.now }, record, timeoutMs, 'investigation');
      },
    }),
    decision: buildDecisionSpec(pinned.definition),
    facts,
  };
}

export interface DisputeDisposition {
  disposition: PolicyDisposition;
  reasons: PolicyReasonCode[];
  ruleId: string | null;
  sensitive: boolean;
}

export function dispositionFor(input: {
  definition: CaseTypeDefinitionData;
  decision: GeneratedDecision;
  evidence: EvidenceCheck;
  steps: (EvidenceStep & { toolName: string | null })[];
  facts: Record<string, unknown>;
  values: ConfigValues;
  currency?: Currency;
  requiredTools?: readonly { name: string; health: 'unknown' | 'green' | 'amber' | 'red' }[];
  inquiries?: Readonly<Record<string, string>>;
}): DisputeDisposition {
  const { definition, decision, evidence, values } = input;
  const currency = input.currency ?? definition.intake.currency;
  const fxRates = values['policy.fx_rates'];
  const facts = buildFacts({
    caseFields: input.facts,
    decision,
    evidence,
    steps: input.steps,
    currency,
    fxRates,
    inquiries: input.inquiries,
  });
  const sensitive = definition.sensitive_when
    ? matchesExpression(definition.sensitive_when, facts)
    : false;
  const result = decideDisposition({
    rules: rulesWithConfig(definition.rules, values),
    default: definition.default,
    facts,
    guardrails: {
      evidence,
      ...outcomeGuardrailFlags(definition.outcomes, decision.outcome),
      workspace: {
        recommendOnly: values['policy.execution_mode'] === 'recommend_only',
        shadow: false,
      },
      requiredTools: input.requiredTools ?? [],
      fxRateMissing: fxRateMissing(currency, fxRates),
      sensitiveHold: sensitive,
    },
  });
  if (result.disposition === 'auto_resolve') {
    return { disposition: 'auto_resolve', reasons: [], ruleId: result.rule_id, sensitive };
  }
  const ruleReason = KNOWN_REASONS.has(result.reasons[0] ?? '')
    ? [result.reasons[0] as PolicyReasonCode]
    : result.rule_disposition === 'auto_resolve'
      ? []
      : ['type_not_auto_eligible' as PolicyReasonCode];
  const guardrails = result.guardrails.map((code) => GUARDRAIL_REASON[code]);
  return {
    disposition: 'needs_review',
    reasons: [...new Set([...ruleReason, ...guardrails])],
    ruleId: result.rule_id,
    sensitive,
  };
}
