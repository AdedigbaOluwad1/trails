import { describe, expect, it } from 'vitest';
import {
  SUBMIT_DECISION,
  decisionJsonSchema,
  decisionSchema,
  normalizeDecisionArgs,
  parseDecision,
  submitDecisionTool,
  type Decision,
} from './decision';

const valid: Decision = {
  classified_type: 'duplicate_charge',
  outcome: 'auto_resolve',
  confidence: 0.95,
  risk_level: 'low',
  fraud_suspected: false,
  recommended_action: 'refund_duplicate',
  reasoning:
    'Two identical card payments to the same merchant two minutes apart, both debited and settled.',
  evidence: [
    {
      tool_call_id: 'stp_01',
      claim: 'A second payment of the same amount exists 120 seconds earlier.',
    },
  ],
  customer_message: 'We found that you were charged twice and we are refunding the second charge.',
};

function with_(overrides: Record<string, unknown>) {
  return { ...valid, ...overrides };
}

describe('decisionSchema', () => {
  it('accepts a complete decision', () => {
    expect(decisionSchema.safeParse(valid).success).toBe(true);
  });

  it.each([-0.01, 1.01, 90, Number.NaN])('rejects confidence %s', (confidence) => {
    expect(parseDecision(with_({ confidence })).ok).toBe(false);
  });

  it('accepts the confidence bounds', () => {
    expect(parseDecision(with_({ confidence: 0 })).ok).toBe(true);
    expect(parseDecision(with_({ confidence: 1 })).ok).toBe(true);
  });

  it('rejects empty or oversized evidence', () => {
    expect(parseDecision(with_({ evidence: [] })).ok).toBe(false);
    const eleven = Array.from({ length: 11 }, () => valid.evidence[0]);
    expect(parseDecision(with_({ evidence: eleven })).ok).toBe(false);
    const ten = Array.from({ length: 10 }, () => valid.evidence[0]);
    expect(parseDecision(with_({ evidence: ten })).ok).toBe(true);
  });

  it('rejects evidence entries without an id or claim', () => {
    expect(parseDecision(with_({ evidence: [{ tool_call_id: '', claim: 'x' }] })).ok).toBe(false);
    expect(parseDecision(with_({ evidence: [{ tool_call_id: 'stp_1', claim: '   ' }] })).ok).toBe(
      false,
    );
    expect(parseDecision(with_({ evidence: [{ claim: 'x' }] })).ok).toBe(false);
  });

  it.each([
    ['classified_type', 'refund_everything'],
    ['outcome', 'approve'],
    ['risk_level', 'critical'],
    ['recommended_action', 'call_customer'],
  ])('rejects an unknown %s', (field, value) => {
    expect(parseDecision(with_({ [field]: value })).ok).toBe(false);
  });

  it('enforces reasoning and customer message length limits', () => {
    expect(parseDecision(with_({ reasoning: 'too short' })).ok).toBe(false);
    expect(parseDecision(with_({ reasoning: 'r'.repeat(1501) })).ok).toBe(false);
    expect(parseDecision(with_({ customer_message: 'short' })).ok).toBe(false);
    expect(parseDecision(with_({ customer_message: 'm'.repeat(801) })).ok).toBe(false);
  });

  it('rejects wrong types that are not an unambiguous string-encoding', () => {
    expect(parseDecision(with_({ confidence: 'high' })).ok).toBe(false);
    expect(parseDecision(with_({ confidence: '0.9x' })).ok).toBe(false);
    expect(parseDecision(with_({ confidence: '' })).ok).toBe(false);
    expect(parseDecision(with_({ confidence: true })).ok).toBe(false);
    expect(parseDecision(with_({ fraud_suspected: 'maybe' })).ok).toBe(false);
    expect(parseDecision(with_({ fraud_suspected: 0 })).ok).toBe(false);
    expect(parseDecision(with_({ fraud_suspected: 'yes' })).ok).toBe(false);
    expect(parseDecision(with_({ evidence: 'not json' })).ok).toBe(false);
    expect(parseDecision(with_({ evidence: '{"tool_call_id":"S1","claim":"x"}' })).ok).toBe(false);
    expect(parseDecision(with_({ evidence: 42 })).ok).toBe(false);
  });

  it('accepts values a model sent as text, then checks them as usual', () => {
    const evidenceText = JSON.stringify(valid.evidence);
    const parsed = parseDecision(
      with_({ evidence: evidenceText, fraud_suspected: ' False ', confidence: '0.9' }),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.evidence).toEqual(valid.evidence);
      expect(parsed.data.fraud_suspected).toBe(false);
      expect(parsed.data.confidence).toBe(0.9);
    }
    expect(parseDecision(with_({ fraud_suspected: 'TRUE' })).ok).toBe(true);
  });

  it('still enforces every rule after reading text values', () => {
    expect(parseDecision(with_({ confidence: '7' })).ok).toBe(false);
    expect(parseDecision(with_({ evidence: '[]' })).ok).toBe(false);
    expect(parseDecision(with_({ evidence: '[{"tool_call_id":"","claim":"x"}]' })).ok).toBe(false);
    const tooMany = JSON.stringify(Array.from({ length: 11 }, () => valid.evidence[0]));
    expect(parseDecision(with_({ evidence: tooMany })).ok).toBe(false);
  });

  it('does not change a decision that was already well formed', () => {
    const args = { ...valid };
    expect(normalizeDecisionArgs(args)).toEqual(args);
    expect(normalizeDecisionArgs(null)).toBeNull();
    expect(normalizeDecisionArgs('text')).toBe('text');
    expect(normalizeDecisionArgs([1])).toEqual([1]);
  });

  it('strips unknown fields', () => {
    const parsed = parseDecision(with_({ extra: 'x' }));
    expect(parsed.ok && 'extra' in parsed.data).toBe(false);
  });
});

describe('parseDecision error messages', () => {
  it('names the failing fields without echoing their values', () => {
    const parsed = parseDecision(with_({ confidence: 7, outcome: 'SECRET-VALUE' }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain('confidence');
      expect(parsed.error).toContain('outcome');
      expect(parsed.error).not.toContain('SECRET-VALUE');
      expect(parsed.error).toContain('submit_decision');
    }
  });

  it('reports unparseable arguments', () => {
    const parsed = parseDecision({ __parse_error: true, raw: '{"outcome": ' });
    expect(parsed).toEqual({
      ok: false,
      error: 'The arguments were not valid JSON. Send a JSON object.',
    });
  });

  it('rejects non-object arguments', () => {
    expect(parseDecision(null).ok).toBe(false);
    expect(parseDecision('approve').ok).toBe(false);
  });
});

describe('submit_decision tool definition', () => {
  it('is generated from the Zod schema', () => {
    expect(submitDecisionTool.name).toBe(SUBMIT_DECISION);
    const schema = submitDecisionTool.parameters as {
      type: string;
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.type).toBe('object');
    expect(schema).not.toHaveProperty('$schema');
    expect([...schema.required].sort()).toEqual(Object.keys(valid).sort());
    expect(schema.properties.confidence).toMatchObject({ minimum: 0, maximum: 1 });
    expect(schema.properties.classified_type!.enum).toHaveLength(6);
    expect(schema.properties.outcome!.enum).toEqual(['auto_resolve', 'escalate', 'reject']);
    expect(schema.properties.evidence).toMatchObject({ minItems: 1, maxItems: 10 });
    expect(schema.properties.reasoning).toMatchObject({ minLength: 50, maxLength: 1500 });
    expect(decisionJsonSchema()).toEqual(submitDecisionTool.parameters);
  });
});
