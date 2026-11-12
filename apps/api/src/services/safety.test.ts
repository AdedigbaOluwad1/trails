import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_SCOPE } from '../db/scope';
import { generateSeed, seedDatabase } from '../seed';
import { createTestDb } from '../test/db';
import { createCase } from './cases';
import { importPack } from './packs';
import { updateSafetySettings } from './safety';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];

async function queuedCase(key: string) {
  const data = generateSeed({ seed: 1, now: NOW });
  const demo = data.demoCases.find((c) => c.expectedClassifiedType === 'failed_transfer_debit')!;
  const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
  return createCase(
    { db, scope: DEMO_SCOPE, now: () => NOW },
    {
      caseType: 'payment-not-credited',
      intake: {
        transaction_id: txn.id,
        customer_id: txn.customerId,
        amount_minor: txn.amountMinor,
        reason_code: 'failed_transfer',
      },
      idempotencyKey: key,
    },
  );
}

beforeEach(async () => {
  ({ db } = createTestDb());
  await seedDatabase(db, { seed: 1, now: NOW });
  await importPack(
    { db, scope: DEMO_SCOPE, actor: 'ada@bank.example', now: () => NOW },
    'payment-not-credited',
    {},
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('kill switch resume', () => {
  it('queues every held case again when the switch is turned off', async () => {
    const first = await queuedCase('held-1');
    const second = await queuedCase('held-2');
    const enqueue = vi.fn(async () => undefined);
    const deps = { db, scope: DEMO_SCOPE, actor: 'ada@bank.example', enqueue, now: () => NOW };

    await updateSafetySettings(deps, { kill_switch: true });
    expect(enqueue).not.toHaveBeenCalled();

    const after = await updateSafetySettings(deps, { kill_switch: false });
    expect(after.kill_switch).toBe(false);
    expect(enqueue.mock.calls.map((call) => (call as unknown[])[0]).sort()).toEqual(
      [first.id, second.id].sort(),
    );
  });

  it('does not re-queue anything when other settings change', async () => {
    await queuedCase('held-3');
    const enqueue = vi.fn(async () => undefined);
    await updateSafetySettings(
      { db, scope: DEMO_SCOPE, actor: 'ada@bank.example', enqueue, now: () => NOW },
      { daily_action_limit: 10 },
    );
    expect(enqueue).not.toHaveBeenCalled();
  });
});
