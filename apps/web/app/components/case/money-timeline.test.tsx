import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MoneyTimeline as Data } from '~/api/generated/model';
import { MoneyTimeline } from './money-timeline';

const timeline: Data = {
  hops: [
    {
      order: 1,
      label: 'Debited from the customer',
      reached: true,
      step_ref: 'S1',
      tool: 'get_ledger_entries',
    },
    {
      order: 2,
      label: 'Settled with the bank',
      reached: false,
      step_ref: 'S2',
      tool: 'get_settlement_status',
    },
    {
      order: 3,
      label: 'Credited or returned',
      reached: false,
      step_ref: 'S1',
      tool: 'get_ledger_entries',
    },
  ],
  stopped_at: 2,
};

const render = (data: Data) =>
  renderToString(<MoneyTimeline timeline={data} onOpenStep={() => {}} />).replaceAll(
    '<!-- -->',
    '',
  );

describe('MoneyTimeline', () => {
  it('says where the money stopped and highlights that hop', () => {
    const html = render(timeline);
    expect(html).toContain(
      'stopped before <span class="font-medium text-text">settled with the bank',
    );
    expect(html).toContain('Stopped here');
    expect(html).toContain('Not reached');
    expect(html).toContain('From get_settlement_status, step S2');
  });

  it('keeps a name in the stopped hop capitalised', () => {
    const named = render({
      hops: timeline.hops.map((h) => (h.order === 2 ? { ...h, label: 'Seen by Cleva' } : h)),
      stopped_at: 2,
    });
    expect(named).toContain('stopped before <span class="font-medium text-text">seen by Cleva');
  });

  it('links every hop with a source to its step as a keyboard-reachable button', () => {
    expect(render(timeline).match(/<button/g)).toHaveLength(3);
  });

  it('says plainly when every hop was reached, and renders nothing without hops', () => {
    const done = render({
      hops: timeline.hops.map((h) => ({ ...h, reached: true })),
      stopped_at: null,
    });
    expect(done).toContain('Every step the tools can see was completed.');
    expect(render({ hops: [], stopped_at: null })).toBe('');
  });
});
