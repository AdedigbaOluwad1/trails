import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CaseTraceStep } from '~/api/generated/model';
import { TraceTimeline, elapsed, keyFacts } from './trace-timeline';

const step = (over: Partial<CaseTraceStep>): CaseTraceStep => ({
  ws_seq: 1,
  seq: 1,
  kind: 'system',
  tool: null,
  tool_version_id: null,
  step_ref: null,
  tool_ok: null,
  tool_error: null,
  facts: null,
  title: 'Investigation started',
  sentence: 'Started the investigation, attempt 1.',
  input: null,
  output: null,
  latency_ms: 0,
  hash: 'h',
  created_at: 1_000,
  ...over,
});

const lookup = step({
  ws_seq: 2,
  kind: 'tool_result',
  tool: 'get_chain_tx',
  step_ref: 'S2',
  tool_ok: true,
  title: 'Checked the chain transaction',
  sentence: 'Checked the chain transaction. Result on chain: success.',
  created_at: 16_000,
  facts: [
    {
      path: 'data.status',
      label: 'Result on chain',
      kind: 'text',
      value: 'success',
      masked: false,
      documented: true,
    },
    {
      path: 'data.finalized',
      label: 'Succeeded and has enough confirmations',
      kind: 'boolean',
      value: true,
      masked: false,
      documented: true,
    },
    {
      path: 'data.hash',
      label: 'Transaction hash',
      kind: 'identifier',
      value: 'abc123',
      masked: false,
      documented: true,
    },
  ],
});

describe('TraceTimeline', () => {
  it('shows plain titles, what each lookup found and where it came from, without tool names or ids', () => {
    const html = renderToStaticMarkup(
      <TraceTimeline steps={[step({}), lookup]} currency="USD" canSeeRaw={false} />,
    );
    expect(html).toContain('Investigation started');
    expect(html).toContain('Checked the chain transaction');
    expect(html).toContain('Source S2');
    expect(html).toContain('Result on chain');
    expect(html).toContain('0:15');
    expect(html).not.toContain('get_chain_tx');
    expect(html).not.toContain('Technical details');
  });

  it('keeps identifiers out of the summary chips', () => {
    expect(keyFacts(lookup.facts).map((fact) => fact.label)).not.toContain('Transaction hash');
  });

  it('formats elapsed time as minutes and seconds', () => {
    expect(elapsed(76_000, 1_000)).toBe('1:15');
  });
});
