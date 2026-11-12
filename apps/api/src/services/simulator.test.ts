import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '../config/service';
import { DEMO_SCOPE } from '../db/scope';
import { disputes } from '../db/schema';
import { getCaseTypeByKey } from '../db/repos/caseTypes';
import { getLatestInvestigation } from '../db/repos/investigations';
import type { AppEnv } from '../env';
import { processDispute } from '../queue/process';
import { generateSeed, seedDatabase } from '../seed';
import type { SeedData } from '../seed/context';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { createExpectedAnswerProvider } from '../test/perfectProvider';
import { simulateRules } from './simulator';

const NOW = Date.UTC(2026, 9, 10, 12);
const CONFIDENCES = [0.97, 0.92, 0.86];

let db: ReturnType<typeof createTestDb>['db'];
let data: SeedData;
let caseTypeId: string;
let disputeIds: string[];

beforeEach(async () => {
  ({ db } = createTestDb());
  data = generateSeed({ seed: 1, now: NOW });
  await seedDatabase(db, { seed: 1, now: NOW });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  const demos = data.demoCases.filter((c) => c.expectedClassifiedType === 'failed_transfer_debit');
  const picked = demos.slice(0, CONFIDENCES.length);
  const confidenceByDemo = new Map(picked.map((d, i) => [d.id, CONFIDENCES[i]!]));
  const provider = createExpectedAnswerProvider(data, (demoId, answer) => ({
    ...answer,
    confidence: confidenceByDemo.get(demoId) ?? answer.confidence,
  }));
  const kv = createFakeKv();
  const config = new ConfigService({
    db,
    scope: DEMO_SCOPE,
    kv: kv.kv,
    aiActiveProfileFallback: 'onprem',
    now: () => NOW,
  });

  disputeIds = [];
  for (const [index, demo] of picked.entries()) {
    const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
    const id = `dsp_sim_${index}`;
    disputeIds.push(id);
    await db.insert(disputes).values({
      id,
      transactionId: txn.id,
      customerId: txn.customerId,
      reasonCode: demo.reasonCode,
      customerNotes: demo.customerNotes,
      amountMinor: txn.amountMinor,
      status: 'queued',
      slaDueAt: NOW + 72 * 3_600_000,
      createdAt: NOW + index,
      updatedAt: NOW + index,
    });
    await processDispute(
      {
        env: { EVIDENCE: createFakeR2().bucket, AI_PROFILES: '[]' } as unknown as AppEnv,
        db,
        scope: DEMO_SCOPE,
        config,
        now: () => NOW + index * 1000,
        getProvider: async (name) => ({
          profile: { name, model: 'scripted' },
          provider,
        }),
      },
      id,
    );
  }
  caseTypeId = (await getCaseTypeByKey(db, DEMO_SCOPE, 'failed-withdrawal'))!.id;
});

const draft = (threshold: number) => ({
  rules: [
    {
      id: 'fraud_flag',
      when: { fact: 'decision.fraud_suspected', eq: true },
      then: { disposition: 'needs_review' as const, reason: 'fraud_suspected' },
    },
    {
      id: 'low_confidence',
      when: { fact: 'decision.confidence', lt: threshold },
      then: { disposition: 'needs_review' as const, reason: 'low_confidence' },
    },
    {
      id: 'confident_fix',
      when: { fact: 'decision.outcome', in: ['reverse_debit', 'refund_duplicate'] },
      then: { disposition: 'auto_resolve' as const, reason: 'all_conditions_met' },
    },
  ],
  default: { disposition: 'needs_review' as const, reason: 'type_not_auto_eligible' },
});

describe('simulateRules', () => {
  it('reports nothing flipped when the draft matches the published rules', async () => {
    const result = await simulateRules({ db, scope: DEMO_SCOPE }, caseTypeId, {
      draft: draft(0.9),
      limit: 100,
    });
    expect(result.compared).toBe(3);
    expect(result.considered).toBe(3);
    expect(result.skipped).toBe(0);
    expect(result.limit).toBe(100);
    expect(result.flipped).toBe(0);
    expect(result.rows.every((r) => !r.flipped)).toBe(true);
  });

  it('shows the cases that flip when the threshold goes up', async () => {
    const baseline = await simulateRules({ db, scope: DEMO_SCOPE }, caseTypeId, {
      draft: draft(0.9),
      limit: 100,
    });
    const autoBefore = baseline.by_disposition.find(
      (d) => d.disposition === 'auto_resolve',
    )!.before;
    expect(autoBefore).toBe(2);

    const result = await simulateRules({ db, scope: DEMO_SCOPE }, caseTypeId, {
      draft: draft(0.95),
      limit: 100,
    });
    expect(result.compared).toBe(3);
    const flipped = result.rows.filter((r) => r.flipped);
    expect(flipped).toHaveLength(1);
    expect(flipped.every((r) => r.after.reason === 'low_confidence')).toBe(true);
    expect(flipped.every((r) => r.before.disposition === 'auto_resolve')).toBe(true);
    expect(result.to_needs_review).toBe(1);
    expect(result.to_auto_resolve).toBe(0);
    expect(result.by_disposition.find((d) => d.disposition === 'auto_resolve')).toEqual({
      disposition: 'auto_resolve',
      before: 2,
      after: 1,
    });
    const keptCase = result.rows.find((r) => !r.flipped && r.after.disposition === 'auto_resolve')!;
    const kept = await getLatestInvestigation(db, DEMO_SCOPE, keptCase.case_id);
    expect(kept?.confidence).toBe(0.97);
    expect(disputeIds).toContain(keptCase.case_id);
  });

  it('shows cases that would newly auto-resolve when the threshold goes down', async () => {
    const result = await simulateRules({ db, scope: DEMO_SCOPE }, caseTypeId, {
      draft: draft(0.5),
      limit: 100,
    });
    expect(result.flipped).toBe(1);
    expect(result.to_auto_resolve).toBe(1);
    expect(result.rows.find((r) => r.flipped)?.case_id).toBe('dsp_sim_2');
    const undecided = await db.query.disputes.findFirst({
      where: (table, { eq }) => eq(table.id, 'dsp_sim_2'),
    });
    expect(undecided?.status).toBe('awaiting_review');
    expect(undecided?.resolvedBy).toBeNull();

    const strict = await simulateRules({ db, scope: DEMO_SCOPE }, caseTypeId, {
      draft: { rules: [], default: { disposition: 'auto_resolve', reason: 'allow_all' } },
      limit: 100,
    });
    expect(strict.flipped).toBe(1);
  });

  it('makes no network calls and respects the limit', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await simulateRules({ db, scope: DEMO_SCOPE }, caseTypeId, {
      draft: draft(0.95),
      limit: 2,
    });
    expect(result.compared).toBe(2);
    expect(result.considered).toBe(2);
    expect(result.limit).toBe(2);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown case type', async () => {
    await expect(
      simulateRules({ db, scope: DEMO_SCOPE }, 'ct_missing', { draft: draft(0.9), limit: 10 }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
