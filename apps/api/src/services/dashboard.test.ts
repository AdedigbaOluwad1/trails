import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { MS_PER_HOUR } from '@trails/shared';
import { appendEntry, appendStep } from '../ledger/writer';
import { createTestDb } from '../test/db';
import { seedPackCases, seedInvestigation } from '../test/cases';
import { seedBase } from '../test/fixtures';
import { computeInsights, computeIntegrity, computeOverview } from './dashboard';

const HOUR = MS_PER_HOUR;
const NOW = 1_800_000_000_000;

describe('dashboard data', () => {
  let ctx: ReturnType<typeof createTestDb>;

  beforeEach(() => {
    ctx = createTestDb();
    seedBase(ctx.db);
  });

  it('builds the overview queue from real cases, ordered by their own deadline', async () => {
    const [a, b, , d] = await seedPackCases(ctx.db, NOW, [
      {
        n: 1,
        state: 'awaiting_review',
        amountMinor: 500_000,
        createdAt: NOW - 5 * HOUR,
        dueAt: NOW + 30 * HOUR,
      },
      {
        n: 2,
        state: 'escalated',
        amountMinor: 250_000,
        createdAt: NOW - 4 * HOUR,
        dueAt: NOW + 6 * HOUR,
      },
      { n: 3, state: 'queued', createdAt: NOW - 3 * HOUR, dueAt: NOW + 40 * HOUR },
      {
        n: 4,
        state: 'resolved',
        resolvedBy: 'agent',
        resolvedAt: NOW - HOUR,
        createdAt: NOW - 3 * HOUR,
        dueAt: NOW + 40 * HOUR,
      },
    ]);
    await seedInvestigation(ctx.db, 'inv_1', a!, {
      status: 'completed',
      outcomeKey: 'reverse_debit',
      confidence: 0.93,
      finishedAt: NOW - HOUR,
    });
    await seedInvestigation(ctx.db, 'inv_2', b!, {
      status: 'completed',
      outcomeKey: 'manual_review',
      confidence: 0.4,
      finishedAt: NOW - HOUR,
    });

    const overview = await computeOverview(ctx.db, DEMO_SCOPE, NOW, true);
    expect(overview.queue.map((item) => item.id)).toEqual([b, a]);
    expect(overview.queue[0]).toMatchObject({
      reference: 'TXN-2',
      case_type: 'Payment not credited',
      outcome_key: 'manual_review',
      outcome_label: 'Manual review',
      confidence: 0.4,
      state: 'escalated',
      sla_due_at: NOW + 6 * HOUR,
      created_at: NOW - 4 * HOUR,
    });
    expect(overview.queue[1]).toMatchObject({
      outcome_label: 'Reverse the debit',
      amount_minor: 500_000,
      sla_due_at: NOW + 30 * HOUR,
    });
    expect(overview.queue.map((item) => item.id)).not.toContain(d);
    expect(overview.awaiting_count).toBe(2);
    expect(overview.value_in_review_minor).toBe(750_000);
    expect(overview.at_risk_count).toBe(1);
    expect(overview.trends.awaiting).toHaveLength(7);
  });

  it('shows an empty queue when no case is waiting', async () => {
    await seedPackCases(ctx.db, NOW, [
      { n: 1, state: 'queued', createdAt: NOW - HOUR, dueAt: NOW + 40 * HOUR },
    ]);
    const overview = await computeOverview(ctx.db, DEMO_SCOPE, NOW, true);
    expect(overview.queue).toEqual([]);
    expect(overview.awaiting_count).toBe(0);
  });

  it('builds insights with overrides and per-type performance', async () => {
    const [one, two] = await seedPackCases(ctx.db, NOW, [
      {
        n: 1,
        state: 'resolved',
        resolvedBy: 'agent',
        resolvedAt: NOW - 2 * HOUR,
        createdAt: NOW - 4 * HOUR,
        dueAt: NOW + 40 * HOUR,
      },
      {
        n: 2,
        state: 'resolved',
        resolvedBy: 'analyst',
        resolvedAt: NOW - HOUR,
        createdAt: NOW - 4 * HOUR,
        dueAt: NOW + 40 * HOUR,
      },
    ]);
    await seedInvestigation(ctx.db, 'inv_2', two!, {
      status: 'completed',
      outcomeKey: 'wait_for_settlement',
      finishedAt: NOW - 2 * HOUR,
    });
    await appendEntry(
      ctx.db,
      DEMO_SCOPE,
      { kind: 'analyst_action', caseId: one, payload: { action: 'approve', actor: 'a@b.c' } },
      { now: () => NOW - 90 * 60_000 },
    );

    await appendEntry(
      ctx.db,
      DEMO_SCOPE,
      {
        kind: 'analyst_action',
        caseId: two,
        payload: {
          action: 'override',
          actor: 'a@b.c',
          to: 'reverse_debit',
          reason: 'Debit was real',
        },
      },
      { now: () => NOW - HOUR },
    );
    const insights = await computeInsights(ctx.db, DEMO_SCOPE, NOW, 30, true);
    expect(insights.days).toBe(30);
    expect(insights.kpis).toHaveLength(4);
    const { backlog } = insights.operations;
    expect(backlog.total).toBe(
      backlog.under_1h + backlog.from_1h_to_24h + backlog.from_1d_to_3d + backlog.over_3d,
    );
    expect(insights.operations.small_sample_below).toBe(10);
    expect(insights.arrivals).toHaveLength(7);
    expect(insights.types[0]).toMatchObject({
      type: 'Payment not credited',
      cases: 2,
      agreement_percent: 50,
    });
    expect(insights.overrides).toEqual([
      {
        case_id: two,
        case_type: 'Payment not credited',
        agent_recommended: 'wait_for_settlement',
        analyst_chose: 'reverse_debit',
        reason: 'Debit was real',
        created_at: NOW - HOUR,
      },
    ]);
  });

  it('verifies the hash chains and reports the first break', async () => {
    const [caseId] = await seedPackCases(ctx.db, NOW, [
      {
        n: 1,
        state: 'resolved',
        resolvedBy: 'agent',
        resolvedAt: NOW - HOUR,
        createdAt: NOW - 3 * HOUR,
        dueAt: NOW + 40 * HOUR,
      },
    ]);
    await seedInvestigation(ctx.db, 'inv_1', caseId!, {
      status: 'completed',
      finishedAt: NOW - HOUR,
    });
    for (const kind of ['system', 'model', 'tool'] as const) {
      await appendStep(ctx.db, DEMO_SCOPE, {
        investigationId: 'inv_1',
        kind,
        toolName: null,
        input: { a: 1 },
        output: { ok: true },
      });
    }

    const clean = await computeIntegrity(ctx.db, DEMO_SCOPE, NOW);
    expect(clean).toMatchObject({
      verified: true,
      investigations_checked: 1,
      steps_checked: 3,
      broken: null,
    });

    ctx.sqlite
      .prepare(
        `update ledger_entries set output_json = '{"ok":false}' where ws_seq = (select min(ws_seq) + 1 from ledger_entries where investigation_id = 'inv_1')`,
      )
      .run();
    const tampered = await computeIntegrity(ctx.db, DEMO_SCOPE, NOW);
    expect(tampered.verified).toBe(false);
    expect(tampered.broken).toEqual({ investigation_id: 'inv_1', seq: 2 });
  });
});
