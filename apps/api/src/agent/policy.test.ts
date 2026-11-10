import { describe, expect, it } from 'vitest';
import { POLICY_REASON_CODES, type PolicyReasonCode } from '@trails/shared';
import { configDefaults } from '../config/keys';
import { applyPolicy, policyConfigFrom, type PolicyConfig, type PolicyInput } from './policy';

const config: PolicyConfig = policyConfigFrom(configDefaults('onprem'));

const evidence = [
  { tool_call_id: 'stp_1', claim: 'a' },
  { tool_call_id: 'stp_2', claim: 'b' },
];

function input(overrides: {
  decision?: Partial<PolicyInput['decision']>;
  evidenceValid?: boolean;
  amountMinor?: number;
  config?: Partial<PolicyConfig>;
}): PolicyInput {
  return {
    decision: {
      classified_type: 'duplicate_charge',
      outcome: 'auto_resolve',
      confidence: 0.95,
      fraud_suspected: false,
      recommended_action: 'refund_duplicate',
      evidence,
      ...overrides.decision,
    },
    evidenceValid: overrides.evidenceValid ?? true,
    dispute: { amountMinor: overrides.amountMinor ?? 1_000_000 },
    config: { ...config, ...overrides.config },
  };
}

const seen = new Set<PolicyReasonCode>();
function check(i: PolicyInput) {
  const result = applyPolicy(i);
  for (const reason of result.reasons) seen.add(reason);
  return result;
}

describe('policy defaults', () => {
  it('maps the default config keys', () => {
    expect(config).toEqual({
      confidenceThreshold: 0.9,
      valueCapMinor: 5_000_000,
      autoTypes: ['failed_transfer_debit', 'duplicate_charge'],
      reviewTypes: ['unauthorised_payment', 'merchant_non_delivery'],
      minEvidenceForAuto: 2,
      executionMode: 'execute',
    });
  });
});

describe('all clear', () => {
  it('auto-resolves a confident, well-evidenced duplicate charge', () => {
    expect(check(input({}))).toEqual({ disposition: 'auto_resolve', reasons: [] });
  });

  it('auto-resolves a confident failed transfer', () => {
    const result = check(
      input({
        decision: { classified_type: 'failed_transfer_debit', recommended_action: 'reverse_debit' },
      }),
    );
    expect(result).toEqual({ disposition: 'auto_resolve', reasons: [] });
  });

  it('treats the thresholds as inclusive', () => {
    const result = check(
      input({
        decision: { confidence: 0.9 },
        amountMinor: 5_000_000,
        config: { minEvidenceForAuto: 2 },
      }),
    );
    expect(result).toEqual({ disposition: 'auto_resolve', reasons: [] });
  });
});

describe('one test per rule', () => {
  it('1 evidence_validation_failed', () => {
    expect(check(input({ evidenceValid: false })).reasons).toEqual(['evidence_validation_failed']);
  });

  it('2 fraud_suspected', () => {
    expect(check(input({ decision: { fraud_suspected: true } })).reasons).toEqual([
      'fraud_suspected',
    ]);
  });

  it('3 review_type for configured review types', () => {
    const result = check(
      input({
        decision: { classified_type: 'merchant_non_delivery' },
        config: { autoTypes: ['merchant_non_delivery'] },
      }),
    );
    expect(result.reasons).toEqual(['review_type', 'action_type_mismatch']);
  });

  it('3 review_type always applies to unknown, even if configured as auto', () => {
    const result = check(
      input({
        decision: { classified_type: 'unknown', recommended_action: 'refund_duplicate' },
        config: { autoTypes: ['unknown'] },
      }),
    );
    expect(result.reasons).toContain('review_type');
    expect(result.reasons).toContain('action_type_mismatch');
  });

  it('4 above_value_cap', () => {
    expect(check(input({ amountMinor: 5_000_001 })).reasons).toEqual(['above_value_cap']);
  });

  it('5 rejection_needs_confirmation', () => {
    expect(check(input({ decision: { outcome: 'reject' } })).reasons).toEqual([
      'rejection_needs_confirmation',
    ]);
  });

  it('6 agent_escalated', () => {
    expect(check(input({ decision: { outcome: 'escalate' } })).reasons).toEqual([
      'agent_escalated',
    ]);
  });

  it('7 low_confidence', () => {
    expect(check(input({ decision: { confidence: 0.89 } })).reasons).toEqual(['low_confidence']);
  });

  it('8 type_not_auto_eligible', () => {
    const result = check(
      input({
        decision: {
          classified_type: 'legitimate_transaction',
          recommended_action: 'refund_duplicate',
        },
      }),
    );
    expect(result.reasons).toEqual(['type_not_auto_eligible', 'action_type_mismatch']);
    expect(
      check(
        input({
          decision: { classified_type: 'duplicate_charge' },
          config: { autoTypes: ['failed_transfer_debit'] },
        }),
      ).reasons,
    ).toEqual(['type_not_auto_eligible']);
  });

  it('9 action_type_mismatch for reverse_debit on the wrong type', () => {
    expect(check(input({ decision: { recommended_action: 'reverse_debit' } })).reasons).toEqual([
      'action_type_mismatch',
    ]);
  });

  it('9 action_type_mismatch for refund_duplicate on the wrong type', () => {
    expect(
      check(input({ decision: { classified_type: 'failed_transfer_debit' } })).reasons,
    ).toEqual(['action_type_mismatch']);
  });

  it.each(['none', 'manual_review'] as const)('9 action_type_mismatch for %s', (action) => {
    expect(check(input({ decision: { recommended_action: action } })).reasons).toEqual([
      'action_type_mismatch',
    ]);
  });

  it('10 insufficient_evidence', () => {
    expect(check(input({ decision: { evidence: [evidence[0]!] } })).reasons).toEqual([
      'insufficient_evidence',
    ]);
    expect(
      check(input({ decision: { evidence: [evidence[0]!] }, config: { minEvidenceForAuto: 1 } }))
        .reasons,
    ).toEqual([]);
  });

  it('11 recommend_only_mode', () => {
    expect(check(input({ config: { executionMode: 'recommend_only' } })).reasons).toEqual([
      'recommend_only_mode',
    ]);
  });
});

describe('combinations', () => {
  it('collects every triggered reason in rule order', () => {
    const result = check(
      input({
        evidenceValid: false,
        amountMinor: 9_000_000,
        decision: { confidence: 0.5, fraud_suspected: true, evidence: [] },
      }),
    );
    expect(result).toEqual({
      disposition: 'needs_review',
      reasons: [
        'evidence_validation_failed',
        'fraud_suspected',
        'above_value_cap',
        'low_confidence',
        'insufficient_evidence',
      ],
    });
  });

  it('routes an unauthorised payment to review with fraud flagged', () => {
    const result = check(
      input({
        decision: {
          classified_type: 'unauthorised_payment',
          outcome: 'escalate',
          confidence: 0.5,
          fraud_suspected: true,
          recommended_action: 'manual_review',
        },
      }),
    );
    expect(result.reasons).toEqual([
      'fraud_suspected',
      'review_type',
      'agent_escalated',
      'low_confidence',
      'type_not_auto_eligible',
      'action_type_mismatch',
    ]);
  });

  it('routes a legitimate transaction rejection to review (no auto-reject)', () => {
    const result = check(
      input({
        decision: {
          classified_type: 'legitimate_transaction',
          outcome: 'reject',
          confidence: 0.97,
          recommended_action: 'none',
        },
      }),
    );
    expect(result).toEqual({
      disposition: 'needs_review',
      reasons: ['rejection_needs_confirmation', 'type_not_auto_eligible', 'action_type_mismatch'],
    });
  });

  it('never auto-resolves an unknown classification', () => {
    const result = check(
      input({
        decision: {
          classified_type: 'unknown',
          outcome: 'escalate',
          confidence: 0,
          recommended_action: 'manual_review',
          evidence: [],
        },
        evidenceValid: false,
      }),
    );
    expect(result.disposition).toBe('needs_review');
    expect(result.reasons).toEqual([
      'evidence_validation_failed',
      'review_type',
      'agent_escalated',
      'low_confidence',
      'type_not_auto_eligible',
      'action_type_mismatch',
      'insufficient_evidence',
    ]);
  });

  it('follows changed configuration', () => {
    const relaxed = {
      confidenceThreshold: 0.5,
      valueCapMinor: 100_000_000,
      minEvidenceForAuto: 1,
    };
    expect(
      check(
        input({
          decision: { confidence: 0.6, evidence: [evidence[0]!] },
          amountMinor: 50_000_000,
          config: relaxed,
        }),
      ).disposition,
    ).toBe('auto_resolve');
  });

  it('never lets an auto-resolve through when any rule fires, regardless of the model', () => {
    for (const decision of [
      { outcome: 'auto_resolve' as const, confidence: 1, fraud_suspected: true },
      { outcome: 'auto_resolve' as const, confidence: 1, classified_type: 'unknown' as const },
    ]) {
      expect(check(input({ decision })).disposition).toBe('needs_review');
    }
  });
});

describe('coverage', () => {
  it('has triggered every policy rule reason at least once', () => {
    const fromPolicy = POLICY_REASON_CODES.filter((code) => code !== 'execution_blocked');
    expect([...seen].sort()).toEqual([...fromPolicy].sort());
  });
});
