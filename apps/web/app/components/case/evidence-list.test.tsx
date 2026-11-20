import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CaseTrace, VerifiedEvidence } from '~/api/generated/model';
import { EvidenceList, evidenceSummary } from './evidence-list';

const trace = {
  currency: 'USD',
  steps: [
    {
      ws_seq: 2,
      seq: 2,
      kind: 'tool_result',
      tool: 'get_chain_tx',
      tool_version_id: null,
      step_ref: 'S2',
      tool_ok: true,
      tool_error: null,
      title: 'Checked the chain transaction',
      sentence: 'Checked the chain transaction.',
      facts: [
        {
          path: 'data.finalized',
          label: 'Succeeded and has enough confirmations',
          kind: 'boolean',
          value: true,
          masked: false,
          documented: true,
        },
      ],
      input: null,
      output: null,
      latency_ms: 0,
      hash: 'h',
      created_at: 1,
    },
  ],
} as unknown as CaseTrace;

const claim = (over: Partial<VerifiedEvidence>): VerifiedEvidence =>
  ({
    step_id: 'S2',
    path: 'data.finalized',
    supports: 'Transaction is finalized on chain',
    quote: 'true',
    verified: true,
    problem: null,
    ...over,
  }) as VerifiedEvidence;

describe('EvidenceList', () => {
  it('leads with the claim and names the source in plain words', () => {
    const html = renderToStaticMarkup(
      <EvidenceList evidence={[claim({})]} trace={trace} canSeeRaw={false} onOpenStep={() => {}} />,
    );
    expect(html).toContain('Transaction is finalized on chain');
    expect(html).toContain('Matches the record');
    expect(html).toContain('Checked the chain transaction');
    expect(html).toContain('Source S2');
    expect(html).not.toContain('get_chain_tx');
    expect(html).not.toContain('Quoted');
  });

  it('shows the quote only to people who can see raw data', () => {
    const html = renderToStaticMarkup(
      <EvidenceList evidence={[claim({})]} trace={trace} canSeeRaw onOpenStep={() => {}} />,
    );
    expect(html).toContain('Quoted: true');
  });

  it('summarises how many claims held up', () => {
    expect(evidenceSummary([claim({}), claim({})])).toContain('all of them match');
    expect(evidenceSummary([claim({}), claim({ verified: false })])).toMatch(
      /^1 of 2 claims could not/,
    );
  });
});
