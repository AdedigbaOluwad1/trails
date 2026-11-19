import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Operations } from '~/api/generated/model';
import { OperationsPanel } from './operations-panel';

const base: Operations = {
  backlog: { total: 7, under_1h: 2, from_1h_to_24h: 3, from_1d_to_3d: 1, over_3d: 1 },
  deadlines: {
    overdue_open: 2,
    due_later_today: 1,
    resolved_late: { value: 0.1, part: 4, whole: 40 },
  },
  resolved_without_escalation: { value: 0.9, part: 36, whole: 40 },
  auto_resolved_overturned: { value: 0.25, part: 1, whole: 4 },
  small_sample_below: 10,
};

const render = (operations: Operations) =>
  renderToString(<OperationsPanel operations={operations} medianLabel="42 min" />).replaceAll(
    '<!-- -->',
    '',
  );

describe('OperationsPanel', () => {
  it('leads with backlog, deadlines, time to resolve, escalation and overturns', () => {
    const html = render(base);
    for (const label of [
      'Open backlog',
      'Past their deadline',
      'Median time to resolve',
      'Resolved without escalation',
      'Auto-resolved, later overturned',
    ]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('90%');
    expect(html).toContain('36 of 40');
    expect(html).toContain('1 more due before midnight');
  });

  it('says when a share rests on too few cases', () => {
    expect(render(base)).toContain('1 of 4. Too few cases to read as a trend');
  });

  it('shows no percentage when nothing has closed yet', () => {
    const empty: Operations = {
      backlog: { total: 0, under_1h: 0, from_1h_to_24h: 0, from_1d_to_3d: 0, over_3d: 0 },
      deadlines: {
        overdue_open: 0,
        due_later_today: 0,
        resolved_late: { value: null, part: 0, whole: 0 },
      },
      resolved_without_escalation: { value: null, part: 0, whole: 0 },
      auto_resolved_overturned: { value: null, part: 0, whole: 0 },
      small_sample_below: 10,
    };
    const html = render(empty);
    expect(html).toContain('None yet');
    expect(html).not.toMatch(/\d+%/);
  });
});
