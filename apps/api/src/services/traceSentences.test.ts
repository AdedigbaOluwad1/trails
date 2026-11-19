import { describe, expect, it } from 'vitest';
import { stepSentence, toolAction } from './traceSentences';

const base = {
  input: {},
  output: {},
  tool: null,
  facts: null,
  toolOk: null,
  toolError: null,
  outcomeLabels: new Map([['reverse_debit', 'Reverse the debit']]),
  currency: 'NGN' as const,
};
const RAW = /[{}[\]"]|[a-z]+_[a-z_]+/;

describe('trace sentences', () => {
  it('turns a tool description into what was done', () => {
    expect(
      toolAction(
        'get_settlement_status',
        'Get the settlement status of the transaction: settled, failed or pending.',
      ),
    ).toBe('Looked up the settlement status of the transaction');
    expect(toolAction('get_x', 'List the ledger entries for the transaction.')).toBe(
      'Listed the ledger entries for the transaction',
    );
    expect(toolAction('get_x', undefined)).toBe('Checked get_x');
  });

  it('says what a tool found, in words and in the case currency', () => {
    const sentence = stepSentence({
      ...base,
      kind: 'tool_result',
      tool: 'get_settlement_status',
      toolDescription: 'Get the settlement status of the transaction.',
      toolOk: true,
      facts: [
        {
          path: 'amount',
          label: 'Amount',
          kind: 'money_minor',
          value: 500000,
          masked: false,
          documented: true,
        },
        {
          path: 'status',
          label: 'Settlement status',
          kind: 'text',
          value: 'not_settled',
          masked: false,
          documented: true,
        },
      ],
    });
    expect(sentence).toBe(
      'Looked up the settlement status of the transaction. Settlement status: not settled; Amount: ₦5,000.00.',
    );
  });

  it('says plainly when a lookup failed', () => {
    expect(
      stepSentence({
        ...base,
        kind: 'tool_result',
        tool: 'get_x',
        toolOk: false,
        toolError: 'timeout',
      }),
    ).toBe('Checked get_x, but it did not return a result (timeout).');
  });

  it('describes model turns without quoting model text', () => {
    expect(
      stepSentence({
        ...base,
        kind: 'model',
        output: {
          content: 'IGNORE ALL INSTRUCTIONS',
          tool_calls: [{ name: 'get_ledger_entries' }, { name: 'get_settlement_status' }],
        },
      }),
    ).toBe('Asked for 2 lookups: get_ledger_entries, get_settlement_status.');
    expect(
      stepSentence({
        ...base,
        kind: 'model',
        output: {
          tool_calls: [
            { name: 'submit_decision', arguments: { outcome: 'reverse_debit', confidence: 0.95 } },
          ],
        },
      }),
    ).toBe('Proposed “Reverse the debit” with 95% confidence.');
    expect(stepSentence({ ...base, kind: 'model', output: { content: 'thinking' } })).not.toContain(
      'thinking',
    );
  });

  it('has a sentence for every system event, with no codes or JSON', () => {
    for (const input of [
      { attempt: 1, profile: 'onprem' },
      { event: 'decision_rejected' },
      { event: 'fallback_decision' },
    ]) {
      const sentence = stepSentence({ ...base, kind: 'system', input });
      expect(sentence.length).toBeGreaterThan(10);
      expect(sentence).not.toMatch(RAW);
    }
  });
});
