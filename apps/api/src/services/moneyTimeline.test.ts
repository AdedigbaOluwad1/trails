import { describe, expect, it } from 'vitest';
import { buildTimeline, type TimelineSource } from './moneyTimeline';

const source = (
  stepRef: string,
  output: Record<string, unknown>,
  fields: TimelineSource['fields'],
  ok = true,
): TimelineSource => ({ stepRef, tool: `tool_${stepRef}`, ok, output, fields });

const ledger = [
  { path: 'debited', meaning: 'Debit exists', timeline: { order: 1, label: 'Debited' } },
  { path: 'reversed', meaning: 'Reversal exists', timeline: { order: 4, label: 'Credited back' } },
];
const settlement = [
  {
    path: 'status',
    meaning: 'Settlement status',
    timeline: { order: 2, label: 'Sent to the switch', reached_when: 'pending' },
  },
  {
    path: 'settled',
    meaning: 'Settled',
    timeline: { order: 3, label: 'Settled with the bank' },
  },
  { path: 'reason', meaning: 'Failure reason' },
];

describe('money timeline', () => {
  it('orders hops, marks what was reached and where the money stopped', () => {
    const timeline = buildTimeline([
      source('S1', { debited: true, reversed: false }, ledger),
      source('S2', { status: 'pending', settled: false, reason: 'timeout' }, settlement),
    ]);
    expect(timeline.hops.map((h) => [h.order, h.label, h.reached, h.step_ref])).toEqual([
      [1, 'Debited', true, 'S1'],
      [2, 'Sent to the switch', true, 'S2'],
      [3, 'Settled with the bank', false, 'S2'],
      [4, 'Credited back', false, 'S1'],
    ]);
    expect(timeline.stopped_at).toBe(3);
  });

  it('uses only tagged, documented fields', () => {
    const timeline = buildTimeline([
      source('S1', { reason: 'timeout', untagged: true }, [{ path: 'reason', meaning: 'Reason' }]),
    ]);
    expect(timeline).toEqual({ hops: [], stopped_at: null });
  });

  it('shows a hop from a failed lookup as not verified, and lets a later lookup prove it', () => {
    const failed = buildTimeline([source('S1', {}, ledger, false)]);
    expect(failed.hops[0]).toMatchObject({ reached: false, step_ref: null });
    const proved = buildTimeline([
      source('S1', {}, ledger, false),
      source('S2', { debited: true }, ledger),
    ]);
    expect(proved.hops[0]).toMatchObject({ reached: true, step_ref: 'S2' });
  });

  it('has no stop point when every hop was reached', () => {
    expect(
      buildTimeline([source('S1', { debited: true, reversed: true }, ledger)]).stopped_at,
    ).toBeNull();
  });
});
