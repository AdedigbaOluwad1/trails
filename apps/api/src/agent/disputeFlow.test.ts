import { describe, expect, it } from 'vitest';
import type { Currency } from '@trails/shared';
import { configDefaults, type ConfigValues } from '../config/keys';
import { failedWithdrawalCaseType } from '../packs/failedWithdrawal';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import type { GeneratedDecision } from './caseTypeDecision';
import { dispositionFor, meaningOf, OUTCOME_MEANING } from './disputeFlow';

const definition = caseTypeDefinitionSchema.parse(failedWithdrawalCaseType);
const defaults = configDefaults('onprem');

const evidenceEntries = [
  { tool_call_id: 'stp_1', claim: 'a', path: 'status' },
  { tool_call_id: 'stp_2', claim: 'b', path: 'status' },
];

function run(
  overrides: {
    decision?: Partial<GeneratedDecision>;
    amountMinor?: number;
    evidenceValid?: boolean;
    evidenceCount?: number;
    values?: Partial<ConfigValues>;
    currency?: Currency;
  } = {},
) {
  const decision: GeneratedDecision = {
    outcome: 'refund_duplicate',
    confidence: 0.95,
    risk_level: 'low',
    fraud_suspected: false,
    reasoning: 'r'.repeat(60),
    evidence: evidenceEntries.slice(0, overrides.evidenceCount ?? 2),
    customer_message: 'm'.repeat(30),
    ...overrides.decision,
  };
  return dispositionFor({
    definition,
    decision,
    evidence: {
      valid: overrides.evidenceValid ?? true,
      problems: [],
      evidence: decision.evidence,
    },
    steps: [],
    facts: { amount_minor: overrides.amountMinor ?? 1_000_000 },
    values: { ...defaults, ...overrides.values },
    currency: overrides.currency,
  });
}

describe('sensitive holds', () => {
  const definitionWithHold = caseTypeDefinitionSchema.parse({
    ...failedWithdrawalCaseType,
    sensitive_when: { fact: 'case.hold_class', eq: 'compliance' },
  });

  function decide(holdClass: string) {
    return dispositionFor({
      definition: definitionWithHold,
      decision: {
        outcome: 'refund_duplicate',
        confidence: 0.95,
        risk_level: 'low',
        fraud_suspected: false,
        reasoning: 'r'.repeat(60),
        evidence: evidenceEntries,
        customer_message: 'm'.repeat(30),
      },
      evidence: { valid: true, problems: [], evidence: evidenceEntries },
      steps: [],
      facts: { amount_minor: 1_000, hold_class: holdClass },
      values: defaults,
    });
  }

  it('sends a matching case to compliance review and marks it sensitive', () => {
    const result = decide('compliance');
    expect(result.sensitive).toBe(true);
    expect(result.disposition).toBe('needs_review');
    expect(result.reasons).toContain('compliance_review');
  });

  it('leaves other cases alone', () => {
    expect(decide('kyc_tier')).toMatchObject({ sensitive: false, disposition: 'auto_resolve' });
  });
});

describe('adverse outcomes', () => {
  const permissive = caseTypeDefinitionSchema.parse({
    ...failedWithdrawalCaseType,
    outcomes: failedWithdrawalCaseType.outcomes.map((o) => ({ ...o, auto_eligible: true })),
    rules: [
      {
        id: 'resolve_everything',
        when: { fact: 'decision.confidence', gte: 0 },
        then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
      },
    ],
  });

  function decide(outcome: string) {
    return dispositionFor({
      definition: permissive,
      decision: {
        outcome,
        confidence: 0.99,
        risk_level: 'low',
        fraud_suspected: false,
        reasoning: 'r'.repeat(60),
        evidence: evidenceEntries,
        customer_message: 'm'.repeat(30),
      },
      evidence: { valid: true, problems: [], evidence: evidenceEntries },
      steps: [],
      facts: { amount_minor: 1_000 },
      values: defaults,
    });
  }

  it('never auto-resolves a rejection, even when a rule and the outcome both allow it', () => {
    expect(decide('reject_legitimate')).toMatchObject({
      disposition: 'needs_review',
      reasons: ['adverse_requires_human'],
    });
  });

  it('still auto-resolves an outcome in the customer favour when the rules allow it', () => {
    expect(decide('reverse_debit')).toMatchObject({ disposition: 'auto_resolve', reasons: [] });
  });
});

describe('dispute disposition from the pack rules and config', () => {
  it('auto-resolves a confident, well-evidenced reversal or refund', () => {
    expect(run()).toMatchObject({ disposition: 'auto_resolve', reasons: [] });
    expect(run({ decision: { outcome: 'reverse_debit' } })).toMatchObject({
      disposition: 'auto_resolve',
    });
  });

  it('treats the thresholds as inclusive', () => {
    expect(
      run({ decision: { confidence: 0.9 }, amountMinor: 5_000_000, evidenceCount: 2 }).disposition,
    ).toBe('auto_resolve');
  });

  it('reviews fraud', () => {
    expect(run({ decision: { fraud_suspected: true } })).toMatchObject({
      disposition: 'needs_review',
      reasons: ['fraud_suspected'],
    });
  });

  it('reviews amounts above the cap and follows the configured cap', () => {
    expect(run({ amountMinor: 5_000_001 }).reasons).toEqual(['above_value_cap']);
    expect(run({ amountMinor: 200, values: { 'policy.value_cap_minor': 100 } }).reasons).toEqual([
      'above_value_cap',
    ]);
  });

  it('compares a foreign amount to the cap after converting it to kobo', () => {
    const values = { 'policy.fx_rates': { USD: 150_000 } };
    expect(run({ currency: 'USD', amountMinor: 3_000, values })).toMatchObject({
      disposition: 'auto_resolve',
      reasons: [],
    });
    expect(run({ currency: 'USD', amountMinor: 3_400, values }).reasons).toEqual([
      'above_value_cap',
    ]);
  });

  it('never auto-resolves a foreign case while its exchange rate is missing', () => {
    const result = run({ currency: 'USD', amountMinor: 100 });
    expect(result.disposition).toBe('needs_review');
    expect(result.reasons).toEqual(['fx_rate_missing']);
    expect(
      run({ currency: 'GBP', amountMinor: 100, values: { 'policy.fx_rates': { USD: 1 } } }),
    ).toMatchObject({ disposition: 'needs_review', reasons: ['fx_rate_missing'] });
  });

  it('reviews low confidence and follows the configured threshold', () => {
    expect(run({ decision: { confidence: 0.89 } }).reasons).toEqual(['low_confidence']);
    expect(
      run({
        decision: { confidence: 0.75 },
        values: { 'policy.confidence_threshold': 0.7 },
      }).disposition,
    ).toBe('auto_resolve');
  });

  it('reviews thin evidence and follows the configured minimum', () => {
    expect(run({ evidenceCount: 1 }).reasons).toEqual(['insufficient_evidence']);
    expect(
      run({ evidenceCount: 1, values: { 'policy.min_evidence_for_auto': 1 } }).disposition,
    ).toBe('auto_resolve');
  });

  it('sends rejections and escalations to review with their own reasons', () => {
    expect(run({ decision: { outcome: 'reject_legitimate' } }).reasons).toEqual([
      'rejection_needs_confirmation',
      'type_not_auto_eligible',
      'adverse_requires_human',
    ]);
    expect(run({ decision: { outcome: 'manual_review' } }).reasons).toEqual([
      'agent_escalated',
      'type_not_auto_eligible',
    ]);
    expect(run({ decision: { outcome: 'escalate_unauthorised' } }).reasons).toContain(
      'agent_escalated',
    );
  });

  it('stops an auto outcome whose type is not configured as automatic', () => {
    const result = run({ values: { 'policy.auto_types': ['failed_transfer_debit'] } });
    expect(result.disposition).toBe('needs_review');
    expect(result.reasons).toEqual(['type_not_auto_eligible']);
    expect(
      run({
        values: { 'policy.review_types': ['duplicate_charge'] },
      }).reasons,
    ).toEqual(['type_not_auto_eligible']);
  });

  it('keeps everything for review when execution is recommend-only', () => {
    expect(run({ values: { 'policy.execution_mode': 'recommend_only' } })).toMatchObject({
      disposition: 'needs_review',
      reasons: ['recommend_only_mode'],
    });
  });

  it('cannot auto-resolve on invalid evidence', () => {
    expect(run({ evidenceValid: false })).toMatchObject({
      disposition: 'needs_review',
      reasons: ['evidence_validation_failed'],
    });
  });

  it('leads with the rule reason, then lists guardrails', () => {
    const result = run({ decision: { confidence: 0.5 }, evidenceValid: false });
    expect(result.reasons).toEqual(['low_confidence', 'evidence_validation_failed']);
  });
});

describe('outcome meanings', () => {
  it('map every outcome of the case type', () => {
    for (const outcome of definition.outcomes) {
      expect(OUTCOME_MEANING[outcome.key], outcome.key).toBeDefined();
    }
    expect(meaningOf('reverse_debit')).toMatchObject({
      classified: 'failed_transfer_debit',
      agent: 'auto_resolve',
      action: 'reverse_debit',
    });
    expect(meaningOf('unheard_of')).toMatchObject({ classified: 'unknown', agent: 'escalate' });
  });
});
