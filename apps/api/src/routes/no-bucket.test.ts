import { DEMO_SCOPE } from '../db/scope';
import { toPackDecision } from '../test/packDecision';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { ConfigService } from '../config/service';
import { disputes } from '../db/schema';
import { processDispute } from '../queue/process';
import { generateSeed, seedDatabase } from '../seed';
import { createFakeKv, createTestDb } from '../test/db';
import { createScriptedProvider, stepIdsFrom, toolTurn } from '../test/fakeProvider';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let txnId: string;
let customerId: string;

const envWithoutBucket = () =>
  ({
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    AI_PROFILES: '[]',
  }) as unknown as AppEnv;

beforeEach(async () => {
  ({ db } = createTestDb());
  const data = generateSeed({ seed: 1, now: NOW });
  await seedDatabase(db, { seed: 1, now: NOW });
  const demo = data.demoCases.find((c) => c.expectedClassifiedType === 'failed_transfer_debit')!;
  const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
  txnId = txn.id;
  customerId = txn.customerId;
  await db.insert(disputes).values({
    id: 'dsp_1',
    transactionId: txnId,
    customerId,
    reasonCode: 'failed_transfer',
    amountMinor: txn.amountMinor,
    status: 'awaiting_review',
    slaDueAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('running without an R2 bucket', () => {
  it('builds the case file on request', async () => {
    const res = await createApp({ db }).request(
      '/api/v1/disputes/dsp_1/case-file',
      {},
      envWithoutBucket(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ dispute: { id: 'dsp_1' } });
  });

  it('still lets an analyst act on a case', async () => {
    const app = createApp({ db, enqueue: async () => undefined });
    const res = await app.request(
      '/api/v1/disputes/dsp_1/escalate',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Needs the fraud team to look' }),
      },
      envWithoutBucket(),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { dispute: { status: string } }).dispute.status).toBe(
      'escalated',
    );
  });

  it('finishes an investigation without trying to store a snapshot', async () => {
    await db.update(disputes).set({ status: 'queued' });
    const { provider } = createScriptedProvider([
      toolTurn([
        { id: 'a', name: 'get_ledger_entries', arguments: {} },
        { id: 'b', name: 'get_settlement_status', arguments: {} },
      ]),
      (request) => {
        const ids = stepIdsFrom(request);
        return toolTurn([
          {
            name: 'submit_decision',
            arguments: toPackDecision(
              {
                classified_type: 'failed_transfer_debit',
                outcome: 'auto_resolve',
                confidence: 0.96,
                risk_level: 'low',
                fraud_suspected: false,
                recommended_action: 'reverse_debit',
                reasoning:
                  'The transfer failed at settlement while the account stayed debited and nothing was returned.',
                evidence: [
                  { tool_call_id: ids[0], claim: 'Debit without a reversal.' },
                  { tool_call_id: ids[1], claim: 'Settlement failed.' },
                ],
                customer_message:
                  'Your transfer failed after your account was debited, so we are returning the money.',
              },
              request,
            ),
          },
        ]);
      },
    ]);
    const kv = createFakeKv();
    const result = await processDispute(
      {
        env: { AI_PROFILES: '[]' } as unknown as AppEnv,
        db,
        scope: DEMO_SCOPE,
        config: new ConfigService({
          db,
          scope: DEMO_SCOPE,
          kv: kv.kv,
          aiActiveProfileFallback: 'onprem',
        }),
        now: () => NOW,
        getProvider: async (name) => ({ profile: { name, model: 'm' }, provider }),
      },
      'dsp_1',
    );
    expect(result.outcome).toBe('resolved');
    expect(console.error).not.toHaveBeenCalledWith(
      expect.stringContaining('case_file_write_failed'),
    );
  });
});
