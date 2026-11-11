import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { MS_PER_HOUR } from '@trails/shared';
import { appendStep } from '../ledger/writer';
import { analystActions } from '../db/schema';
import { createTestDb } from '../test/db';
import { addDispute, addInvestigation, addTransaction, seedBase } from '../test/fixtures';
import { computeInsights, computeIntegrity, computeOverview } from './dashboard';

const HOUR = MS_PER_HOUR;
const NOW = 1_800_000_000_000;

describe('dashboard data', () => {
  let ctx: ReturnType<typeof createTestDb>;

  function dispute(n: number, overrides: Parameters<typeof addDispute>[3] = {}) {
    addTransaction(ctx.db, `txn_${n}`);
    addDispute(ctx.db, `dsp_${n}`, `txn_${n}`, {
      createdAt: NOW - (n + 2) * HOUR,
      updatedAt: NOW - n * HOUR,
      slaDueAt: NOW + 40 * HOUR,
      ...overrides,
    });
  }

  beforeEach(() => {
    ctx = createTestDb();
    seedBase(ctx.db);
  });

  it('builds the overview queue with the agent recommendation, ordered by deadline', async () => {
    dispute(1, {
      status: 'awaiting_review',
      classifiedType: 'unauthorised_payment',
      slaDueAt: NOW + 30 * HOUR,
      amountMinor: 500_000,
    });
    dispute(2, {
      status: 'escalated',
      classifiedType: 'merchant_non_delivery',
      slaDueAt: NOW + 6 * HOUR,
      amountMinor: 250_000,
    });
    dispute(3, { status: 'queued' });
    addInvestigation(ctx.db, 'inv_1', 'dsp_1', {
      status: 'completed',
      outcome: 'auto_resolve',
      confidence: 0.93,
      policyReasonsJson: JSON.stringify(['review_type', 'not_a_code']),
      finishedAt: NOW - HOUR,
    });
    addInvestigation(ctx.db, 'inv_2', 'dsp_2', {
      status: 'completed',
      outcome: 'escalate',
      confidence: 0.4,
      finishedAt: NOW - HOUR,
    });

    const overview = await computeOverview(ctx.db, DEMO_SCOPE, NOW);
    expect(overview.queue.map((item) => item.id)).toEqual(['dsp_2', 'dsp_1']);
    expect(overview.queue[0]).toMatchObject({ recommendation: 'escalate', confidence: 0.4 });
    expect(overview.queue[1]).toMatchObject({
      recommendation: 'approve',
      reasons: ['review_type'],
    });
    expect(overview.awaiting_count).toBe(2);
    expect(overview.value_in_review_minor).toBe(750_000);
    expect(overview.at_risk_count).toBe(1);
    expect(overview.trends.awaiting).toHaveLength(7);
  });

  it('builds insights with overrides and per-type performance', async () => {
    dispute(1, {
      status: 'resolved',
      resolvedBy: 'agent',
      resolvedAt: NOW - 2 * HOUR,
      classifiedType: 'failed_transfer_debit',
    });
    dispute(2, {
      status: 'resolved',
      resolvedBy: 'analyst',
      resolvedAt: NOW - HOUR,
      classifiedType: 'failed_transfer_debit',
    });
    addInvestigation(ctx.db, 'inv_2', 'dsp_2', {
      status: 'completed',
      recommendedAction: 'refund_duplicate',
      finishedAt: NOW - 2 * HOUR,
    });
    ctx.db
      .insert(analystActions)
      .values([
        {
          id: 'act_1',
          disputeId: 'dsp_2',
          actorEmail: 'a@b.c',
          action: 'override',
          overrideAction: 'reverse_debit',
          reason: 'Debit was real',
          createdAt: NOW - HOUR,
        },
        {
          id: 'act_2',
          disputeId: 'dsp_1',
          actorEmail: 'a@b.c',
          action: 'approve',
          overrideAction: null,
          reason: null,
          createdAt: NOW - 90 * 60_000,
        },
      ])
      .run();

    const insights = await computeInsights(ctx.db, DEMO_SCOPE, NOW, 30);
    expect(insights.days).toBe(30);
    expect(insights.kpis).toHaveLength(4);
    expect(insights.arrivals).toHaveLength(7);
    expect(insights.types[0]).toMatchObject({
      type: 'failed_transfer_debit',
      cases: 2,
      agreement_percent: 50,
    });
    expect(insights.overrides).toEqual([
      {
        dispute_id: 'dsp_2',
        classified_type: 'failed_transfer_debit',
        agent_recommended: 'refund_duplicate',
        analyst_chose: 'reverse_debit',
        reason: 'Debit was real',
        created_at: NOW - HOUR,
      },
    ]);
  });

  it('verifies the hash chains and reports the first break', async () => {
    dispute(1, { status: 'resolved', resolvedBy: 'agent', resolvedAt: NOW - HOUR });
    addInvestigation(ctx.db, 'inv_1', 'dsp_1', { status: 'completed', finishedAt: NOW - HOUR });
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
