import { describe, expect, it } from 'vitest';
import { configDefaults } from '../config/keys';
import { applyPolicy, policyConfigFrom, type PolicyConfig } from '../agent/policy';
import type { EvidenceCheck } from '../agent/evidence';
import { ruleSchema } from '../schemas/rules';
import { decideDisposition, type GuardrailInput } from './decide';
import { evaluateRuleSet, resolveFact, type Facts } from './evaluate';
import { buildFacts } from './facts';
import type { Rule } from './types';

const rule = (id: string, when: unknown, disposition = 'auto_resolve', reason = id): Rule =>
  ruleSchema.parse({ id, when, then: { disposition, reason } });

const facts = (overrides: Partial<Facts> = {}): Facts => ({
  case: { amount_minor: 250000, channel: 'card' },
  decision: { outcome: 'refund', confidence: 0.95, fraud_suspected: false },
  evidence: { count: 2, valid: true },
  tool: { check_payment: { status: 'failed', 'customer.tier': 'gold', rows: [{ n: 3 }] } },
  ...overrides,
});

const fallback = { disposition: 'needs_review', reason: 'no_rule_matched' } as const;

describe('resolveFact', () => {
  it('reads each namespace, flat tool keys and nested paths', () => {
    const f = facts();
    expect(resolveFact(f, 'case.amount_minor')).toBe(250000);
    expect(resolveFact(f, 'decision.confidence')).toBe(0.95);
    expect(resolveFact(f, 'evidence.count')).toBe(2);
    expect(resolveFact(f, 'tool.check_payment.status')).toBe('failed');
    expect(resolveFact(f, 'tool.check_payment.customer.tier')).toBe('gold');
    expect(resolveFact(f, 'tool.check_payment.rows[0].n')).toBe(3);
    expect(resolveFact(f, 'tool.other.status')).toBeUndefined();
    expect(resolveFact(f, 'bogus.x')).toBeUndefined();
  });
});

describe('operators', () => {
  const evalOne = (when: unknown, f = facts()) =>
    evaluateRuleSet([rule('rule_a', when)], fallback, f).rule_id === 'rule_a';

  it.each([
    [{ fact: 'case.channel', eq: 'card' }, true],
    [{ fact: 'case.channel', eq: 'bank' }, false],
    [{ fact: 'case.channel', neq: 'bank' }, true],
    [{ fact: 'case.amount_minor', gt: 250000 }, false],
    [{ fact: 'case.amount_minor', gte: 250000 }, true],
    [{ fact: 'case.amount_minor', lt: 250001 }, true],
    [{ fact: 'case.amount_minor', lte: 249999 }, false],
    [{ fact: 'case.channel', in: ['card', 'ussd'] }, true],
    [{ fact: 'case.channel', in: ['ussd'] }, false],
    [{ fact: 'case.channel', gt: 1 }, false],
    [
      {
        all: [
          { fact: 'case.channel', eq: 'card' },
          { fact: 'decision.confidence', gte: 0.9 },
        ],
      },
      true,
    ],
    [
      {
        all: [
          { fact: 'case.channel', eq: 'card' },
          { fact: 'decision.confidence', gte: 0.99 },
        ],
      },
      false,
    ],
    [
      {
        any: [
          { fact: 'case.channel', eq: 'bank' },
          { fact: 'decision.confidence', gte: 0.9 },
        ],
      },
      true,
    ],
    [{ not: { fact: 'case.channel', eq: 'bank' } }, true],
    [{ not: { fact: 'case.channel', eq: 'card' } }, false],
  ])('%j -> %s', (when, expected) => {
    expect(evalOne(when)).toBe(expected);
  });
});

describe('missing facts', () => {
  it('never match, even under not or neq, and are reported in the trace', () => {
    for (const when of [
      { fact: 'tool.check_payment.nope', eq: 'x' },
      { fact: 'tool.check_payment.nope', neq: 'x' },
      { not: { fact: 'tool.check_payment.nope', eq: 'x' } },
      {
        any: [
          { fact: 'case.channel', eq: 'card' },
          { fact: 'case.missing_one', eq: 1 },
        ],
      },
    ]) {
      const result = evaluateRuleSet([rule('rule_a', when)], fallback, facts());
      expect(result.rule_id).toBeNull();
      expect(result.disposition).toBe('needs_review');
      expect(result.trace[0]!.missing_facts.length).toBeGreaterThan(0);
    }
  });
});

describe('ordering', () => {
  it('the first matching rule wins, in order', () => {
    const rules = [
      rule('first', { fact: 'case.channel', eq: 'bank' }),
      rule('second', { fact: 'case.channel', eq: 'card' }, 'needs_review', 'second_reason'),
      rule('third', { fact: 'case.channel', eq: 'card' }),
    ];
    const result = evaluateRuleSet(rules, fallback, facts());
    expect(result).toMatchObject({
      rule_id: 'second',
      disposition: 'needs_review',
      reason: 'second_reason',
    });
    expect(result.trace.map((t) => [t.rule_id, t.matched])).toEqual([
      ['first', false],
      ['second', true],
    ]);
  });

  it('uses the default when nothing matches, and for an empty list', () => {
    expect(evaluateRuleSet([], fallback, facts())).toMatchObject({
      rule_id: null,
      reason: 'no_rule_matched',
    });
    const auto = { disposition: 'auto_resolve', reason: 'default_auto' } as const;
    expect(
      evaluateRuleSet([rule('rule_a', { fact: 'case.channel', eq: 'x' })], auto, facts()),
    ).toMatchObject({ disposition: 'auto_resolve', rule_id: null });
  });
});

describe('guardrails', () => {
  const autoRule = [rule('always', { fact: 'case.channel', eq: 'card' })];
  const clear: GuardrailInput = {
    evidence: { valid: true },
    outcomeAutoEligible: true,
    workspace: { recommendOnly: false, shadow: false },
    requiredTools: [{ name: 'check_payment', health: 'green' }],
  };
  const decide = (guardrails: Partial<GuardrailInput>) =>
    decideDisposition({
      rules: autoRule,
      default: fallback,
      facts: facts(),
      guardrails: { ...clear, ...guardrails },
    });

  it('lets a rule auto-resolve when every guardrail is clear', () => {
    expect(decide({})).toMatchObject({
      disposition: 'auto_resolve',
      guardrails: [],
      reasons: ['always'],
    });
  });

  it.each([
    ['invalid_evidence', { evidence: { valid: false } }],
    ['outcome_not_auto_eligible', { outcomeAutoEligible: false }],
    ['recommend_only_workspace', { workspace: { recommendOnly: true, shadow: false } }],
    ['shadow_workspace', { workspace: { recommendOnly: false, shadow: true } }],
    ['required_tool_red', { requiredTools: [{ name: 'check_payment', health: 'red' as const }] }],
  ])('%s forces review even though the rule says auto_resolve', (code, override) => {
    const result = decide(override as Partial<GuardrailInput>);
    expect(result.disposition).toBe('needs_review');
    expect(result.rule_disposition).toBe('auto_resolve');
    expect(result.guardrails).toEqual([code]);
    expect(result.reasons).toEqual(['always', code]);
  });

  it('treats amber and unknown tools as not red', () => {
    expect(
      decide({
        requiredTools: [
          { name: 'a', health: 'amber' },
          { name: 'b', health: 'unknown' },
        ],
      }).disposition,
    ).toBe('auto_resolve');
  });

  it('lists every guardrail that fires', () => {
    const result = decide({
      evidence: { valid: false },
      outcomeAutoEligible: false,
      workspace: { recommendOnly: true, shadow: true },
    });
    expect(result.guardrails).toEqual([
      'invalid_evidence',
      'outcome_not_auto_eligible',
      'recommend_only_workspace',
      'shadow_workspace',
    ]);
  });

  it('cannot be configured away by a rule written to ignore them', () => {
    const permissive = [rule('anything', { not: { fact: 'case.channel', eq: 'nothing' } })];
    const result = decideDisposition({
      rules: permissive,
      default: { disposition: 'auto_resolve', reason: 'default_auto' },
      facts: facts(),
      guardrails: { ...clear, evidence: { valid: false } },
    });
    expect(result.disposition).toBe('needs_review');
  });
});

describe('buildFacts', () => {
  const evidence: EvidenceCheck = {
    valid: true,
    problems: [],
    evidence: [
      { tool_call_id: 'stp_1', claim: 'a' },
      { tool_call_id: 'stp_1', claim: 'b' },
      { tool_call_id: 'stp_2', claim: 'c' },
    ],
  };

  it('builds namespaces from the case, decision, evidence and last good tool results', () => {
    const built = buildFacts({
      caseFields: { amount_minor: 5 },
      decision: {
        outcome: 'x',
        confidence: 0.8,
        reasoning: 'secret reasoning',
        customer_message: 'hello',
        evidence: [],
      },
      evidence,
      steps: [
        {
          id: 'stp_1',
          seq: 1,
          kind: 'tool',
          toolName: 'a',
          outputJson: '{"ok":true,"output":{"s":"old"}}',
        },
        {
          id: 'stp_2',
          seq: 2,
          kind: 'tool',
          toolName: 'a',
          outputJson: '{"ok":true,"output":{"s":"new"}}',
        },
        {
          id: 'stp_3',
          seq: 3,
          kind: 'tool',
          toolName: 'b',
          outputJson: '{"ok":false,"error":"x"}',
        },
        {
          id: 'stp_4',
          seq: 4,
          kind: 'tool',
          toolName: 'c',
          outputJson: '{"ok":true,"data":{"n":1}}',
        },
        { id: 'stp_5', seq: 5, kind: 'tool', toolName: 'd', outputJson: 'garbage' },
      ],
    });
    expect(built.decision).toEqual({ outcome: 'x', confidence: 0.8 });
    expect(built.evidence).toEqual({ count: 3, valid: true, distinct_steps: 2 });
    expect(built.tool).toEqual({ a: { s: 'new' }, c: { n: 1 } });
    expect(built.case).toEqual({ amount_minor: 5 });
  });
});

describe('the old dispute policy expressed as rules', () => {
  const types = [
    'failed_transfer_debit',
    'duplicate_charge',
    'unauthorised_payment',
    'merchant_non_delivery',
    'legitimate_transaction',
    'unknown',
  ] as const;
  const actions = ['reverse_debit', 'refund_duplicate', 'manual_review', 'none'] as const;
  const outcomes = ['auto_resolve', 'escalate', 'reject'] as const;

  function legacyRules(config: PolicyConfig): Rule[] {
    return [
      rule(
        'auto_fix',
        {
          all: [
            { fact: 'decision.outcome', eq: 'auto_resolve' },
            { fact: 'decision.confidence', gte: config.confidenceThreshold },
            { fact: 'decision.fraud_suspected', eq: false },
            { fact: 'case.amount_minor', lte: config.valueCapMinor },
            { fact: 'decision.classified_type', in: [...config.autoTypes] },
            { not: { fact: 'decision.classified_type', in: [...config.reviewTypes, 'unknown'] } },
            { fact: 'evidence.count', gte: config.minEvidenceForAuto },
            {
              any: [
                {
                  all: [
                    { fact: 'decision.recommended_action', eq: 'reverse_debit' },
                    { fact: 'decision.classified_type', eq: 'failed_transfer_debit' },
                  ],
                },
                {
                  all: [
                    { fact: 'decision.recommended_action', eq: 'refund_duplicate' },
                    { fact: 'decision.classified_type', eq: 'duplicate_charge' },
                  ],
                },
              ],
            },
          ],
        },
        'auto_resolve',
        'all_conditions_met',
      ),
    ];
  }

  const base = policyConfigFrom(configDefaults('onprem'));
  const configs: PolicyConfig[] = [
    base,
    { ...base, autoTypes: ['merchant_non_delivery', 'duplicate_charge'] },
    { ...base, confidenceThreshold: 0.7, minEvidenceForAuto: 1, valueCapMinor: 100 },
    { ...base, executionMode: 'recommend_only' },
  ];

  it('gives the same disposition as the old policy on every combination', () => {
    let compared = 0;
    for (const config of configs)
      for (const type of types)
        for (const action of actions)
          for (const outcome of outcomes)
            for (const fraud of [false, true])
              for (const confidence of [0.5, 0.7, 0.9, 0.95])
                for (const amount of [100, 101, 5_000_000, 5_000_001])
                  for (const count of [1, 2])
                    for (const valid of [true, false]) {
                      const oldResult = applyPolicy({
                        decision: {
                          classified_type: type,
                          outcome,
                          confidence,
                          fraud_suspected: fraud,
                          recommended_action: action,
                          evidence: Array.from({ length: count }, (_, i) => ({
                            tool_call_id: `s${i}`,
                            claim: 'c',
                          })),
                        },
                        evidenceValid: valid,
                        dispute: { amountMinor: amount },
                        config,
                      });
                      const next = decideDisposition({
                        rules: legacyRules(config),
                        default: fallback,
                        facts: {
                          case: { amount_minor: amount },
                          decision: {
                            classified_type: type,
                            outcome,
                            confidence,
                            fraud_suspected: fraud,
                            recommended_action: action,
                          },
                          evidence: { count, valid },
                          tool: {},
                        },
                        guardrails: {
                          evidence: { valid },
                          outcomeAutoEligible: true,
                          workspace: {
                            recommendOnly: config.executionMode === 'recommend_only',
                            shadow: false,
                          },
                          requiredTools: [],
                        },
                      });
                      expect(
                        next.disposition,
                        JSON.stringify({
                          config,
                          type,
                          action,
                          outcome,
                          fraud,
                          confidence,
                          amount,
                          count,
                          valid,
                        }),
                      ).toBe(oldResult.disposition);
                      compared += 1;
                    }
    expect(compared).toBe(4 * 6 * 4 * 3 * 2 * 4 * 4 * 2 * 2);
  });
});
