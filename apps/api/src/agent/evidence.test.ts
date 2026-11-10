import { describe, expect, it } from 'vitest';
import type { Decision } from './decision';
import { validateEvidence, type EvidenceStep } from './evidence';

const steps: EvidenceStep[] = [
  { id: 'stp_ok', seq: 1, kind: 'tool', outputJson: '{"ok":true,"data":{}}' },
  { id: 'stp_ok2', seq: 2, kind: 'tool', outputJson: '{"ok":true,"data":{"a":1}}' },
  {
    id: 'stp_failed',
    seq: 3,
    kind: 'tool',
    outputJson: '{"ok":false,"error":"Transaction not found"}',
  },
  { id: 'stp_model', seq: 4, kind: 'model', outputJson: '{"content":"hi"}' },
  { id: 'stp_system', seq: 5, kind: 'system', outputJson: '{"ok":true}' },
  { id: 'stp_garbled', seq: 6, kind: 'tool', outputJson: 'not json' },
  {
    id: 'stp_truncated_ok',
    seq: 7,
    kind: 'tool',
    outputJson: '{"ok":true,"truncated":true,"preview":"..."}',
  },
];

function decisionWith(evidence: Decision['evidence']) {
  return { evidence };
}

describe('short step references', () => {
  it('count tool results only: S1 is the first tool step, whatever came before it', () => {
    const result = validateEvidence(
      decisionWith([
        { tool_call_id: 'S1', claim: 'first' },
        { tool_call_id: ' s2 ', claim: 'second' },
        { tool_call_id: 'S5', claim: 'fifth tool result' },
        { tool_call_id: 'stp_truncated_ok', claim: 'full id still works' },
      ]),
      steps,
    );
    expect(result.valid).toBe(true);
    expect(result.evidence.map((e) => e.tool_call_id)).toEqual([
      'stp_ok',
      'stp_ok2',
      'stp_truncated_ok',
      'stp_truncated_ok',
    ]);
    expect(result.evidence.map((e) => e.claim)).toEqual([
      'first',
      'second',
      'fifth tool result',
      'full id still works',
    ]);
  });

  it('never resolves to a model or system step', () => {
    const modelFirst: EvidenceStep[] = [
      {
        id: 'stp_start',
        seq: 1,
        kind: 'system',
        outputJson: '{"message":"Investigation started"}',
      },
      { id: 'stp_model', seq: 2, kind: 'model', outputJson: '{"content":null}' },
      { id: 'stp_tool', seq: 3, kind: 'tool', outputJson: '{"ok":true,"data":{}}' },
    ];
    const first = validateEvidence(decisionWith([{ tool_call_id: 'S1', claim: 'x' }]), modelFirst);
    expect(first.valid).toBe(true);
    expect(first.evidence[0]!.tool_call_id).toBe('stp_tool');
    const second = validateEvidence(decisionWith([{ tool_call_id: 'S2', claim: 'x' }]), modelFirst);
    expect(second.valid).toBe(false);
    expect(second.problems[0]).toContain('is not a step of this investigation');
  });

  it('rejects references past the last tool result, zero, and failed tool results', () => {
    for (const [ref, text] of [
      ['S6', 'is not a step of this investigation'],
      ['S99', 'is not a step of this investigation'],
      ['S0', 'is not a step of this investigation'],
      ['S3', 'did not return a successful result'],
      ['S4', 'did not return a successful result'],
    ] as const) {
      const result = validateEvidence(decisionWith([{ tool_call_id: ref, claim: 'x' }]), steps);
      expect(result.valid, ref).toBe(false);
      expect(result.problems[0], ref).toContain(text);
    }
  });

  it('does not guess when an id is almost right', () => {
    for (const ref of ['stp_ok ', 'STP_OK', 'stp_o', 'S1x', 'step 1', 'S-1', '1']) {
      const result = validateEvidence(decisionWith([{ tool_call_id: ref, claim: 'x' }]), steps);
      expect(result.valid, ref).toBe(false);
    }
  });

  it('leaves unresolvable references unchanged in the normalised evidence', () => {
    const result = validateEvidence(
      decisionWith([{ tool_call_id: 'stp_made_up', claim: 'x' }]),
      steps,
    );
    expect(result.evidence).toEqual([{ tool_call_id: 'stp_made_up', claim: 'x' }]);
  });
});

describe('validateEvidence', () => {
  it('accepts citations of successful tool steps', () => {
    const result = validateEvidence(
      decisionWith([
        { tool_call_id: 'stp_ok', claim: 'The debit exists.' },
        { tool_call_id: 'stp_ok2', claim: 'The settlement failed.' },
        { tool_call_id: 'stp_truncated_ok', claim: 'History shows a repeat purchase.' },
      ]),
      steps,
    );
    expect(result).toMatchObject({ valid: true, problems: [] });
  });

  it('rejects an empty evidence list', () => {
    const result = validateEvidence(decisionWith([]), steps);
    expect(result.valid).toBe(false);
    expect(result.problems).toEqual(['No evidence was cited.']);
  });

  it('rejects ids that are not steps of the investigation', () => {
    const result = validateEvidence(
      decisionWith([{ tool_call_id: 'stp_from_elsewhere', claim: 'x' }]),
      steps,
    );
    expect(result.valid).toBe(false);
    expect(result.problems[0]).toContain('stp_from_elsewhere is not a step of this investigation');
  });

  it('rejects model and system steps', () => {
    for (const id of ['stp_model', 'stp_system']) {
      const result = validateEvidence(decisionWith([{ tool_call_id: id, claim: 'x' }]), steps);
      expect(result.valid, id).toBe(false);
      expect(result.problems[0]).toContain('is not a tool call');
    }
  });

  it('rejects tool steps that failed or cannot be read', () => {
    for (const id of ['stp_failed', 'stp_garbled']) {
      const result = validateEvidence(decisionWith([{ tool_call_id: id, claim: 'x' }]), steps);
      expect(result.valid, id).toBe(false);
      expect(result.problems[0]).toContain('did not return a successful result');
    }
  });

  it('rejects blank claims', () => {
    const result = validateEvidence(
      decisionWith([{ tool_call_id: 'stp_ok', claim: '   ' }]),
      steps,
    );
    expect(result.valid).toBe(false);
    expect(result.problems).toEqual(['evidence[0]: the claim is empty.']);
  });

  it('reports every problem with its position', () => {
    const result = validateEvidence(
      decisionWith([
        { tool_call_id: 'stp_ok', claim: 'fine' },
        { tool_call_id: 'stp_failed', claim: 'bad tool' },
        { tool_call_id: 'nope', claim: '' },
      ]),
      steps,
    );
    expect(result.valid).toBe(false);
    expect(result.problems).toHaveLength(3);
    expect(result.problems[0]).toContain('evidence[1]');
    expect(result.problems[1]).toContain('evidence[2]');
    expect(result.problems[2]).toContain('evidence[2]');
  });

  it('is not fooled by an empty step list', () => {
    expect(validateEvidence(decisionWith([{ tool_call_id: 'stp_ok', claim: 'x' }]), []).valid).toBe(
      false,
    );
  });
});

describe('field paths and quotes', () => {
  const gatewayStep: EvidenceStep = {
    id: 'stp_gw',
    seq: 1,
    kind: 'tool',
    outputJson: JSON.stringify({
      ok: true,
      output: { status: 'failed', 'customer.account': '****6789', amount: 500000, flagged: false },
    }),
  };
  const legacyStep: EvidenceStep = {
    id: 'stp_legacy',
    seq: 2,
    kind: 'tool',
    outputJson: JSON.stringify({
      ok: true,
      data: { settlement: { status: 'pending' }, rows: [{ n: 1 }] },
    }),
  };
  const truncatedStep: EvidenceStep = {
    id: 'stp_cut',
    seq: 3,
    kind: 'tool',
    outputJson: JSON.stringify({ ok: true, truncated: true, preview: '...' }),
  };
  const all = [gatewayStep, legacyStep, truncatedStep];
  const check = (entry: Record<string, unknown>, options = {}) =>
    validateEvidence(
      decisionWith([{ tool_call_id: 'stp_gw', claim: 'c', ...entry }] as Decision['evidence']),
      all,
      options,
    );

  it('accepts a path that exists and a quote that matches', () => {
    expect(check({ path: 'status', quote: 'failed' }).valid).toBe(true);
    expect(check({ path: 'customer.account', quote: '****6789' }).valid).toBe(true);
    expect(check({ path: 'amount', quote: '500000' }).valid).toBe(true);
    expect(check({ path: 'flagged', quote: 'false' }).valid).toBe(true);
    expect(check({ path: 'status' }).valid).toBe(true);
  });

  it('follows nested paths in older stored results', () => {
    const result = validateEvidence(
      decisionWith([
        { tool_call_id: 'stp_legacy', claim: 'c', path: 'settlement.status', quote: 'pending' },
        { tool_call_id: 'stp_legacy', claim: 'c', path: 'rows[0].n', quote: '1' },
      ]),
      all,
    );
    expect(result.valid).toBe(true);
  });

  it('flags a missing step', () => {
    const result = check({ tool_call_id: 'stp_nope', path: 'status' });
    expect(result.valid).toBe(false);
    expect(result.problems[0]).toContain('not a step');
  });

  it('flags a path that is not in the stored response', () => {
    const result = check({ path: 'settlement.status' });
    expect(result.valid).toBe(false);
    expect(result.problems[0]).toContain('is not in the result');
  });

  it('flags a quote that does not match', () => {
    const result = check({ path: 'status', quote: 'success' });
    expect(result.valid).toBe(false);
    expect(result.problems[0]).toContain('quote does not match');
    expect(check({ path: 'amount', quote: '500001' }).valid).toBe(false);
    expect(check({ path: 'amount', quote: '' }).valid).toBe(false);
  });

  it('cannot verify a path against a truncated result', () => {
    const result = check({ tool_call_id: 'stp_cut', path: 'status' });
    expect(result.valid).toBe(false);
    expect(result.problems[0]).toContain('cut short');
  });

  it('requires a path when asked to', () => {
    expect(check({}).valid).toBe(true);
    const strict = check({}, { requirePath: true });
    expect(strict.valid).toBe(false);
    expect(strict.problems[0]).toContain('no field path');
  });

  it('does not check paths against failed results', () => {
    const result = validateEvidence(
      decisionWith([{ tool_call_id: 'stp_failed', claim: 'c', path: 'x' }]),
      steps,
    );
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain('did not return a successful result');
  });
});
