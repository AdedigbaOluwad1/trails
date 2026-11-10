import { ID_PREFIXES, MS_PER_HOUR, SLA_HOURS, type ClassifiedType } from '@trails/shared';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { newId } from '../db/ids';
import {
  countUnconsumedDemoCases,
  demoCaseConsumedUpdate,
  listDemoCases,
  listDemoEvalRows,
  listUnconsumedDemoCases,
} from '../db/repos/demoCases';
import { findOpenDisputeForTransaction, updateDispute } from '../db/repos/disputes';
import { disputeInsert } from '../db/repos/resolution';
import { getTransactionById } from '../db/repos/transactions';
import { buildEvalReport } from './evaluation';

const DEFAULT_COUNT = 3;

export interface DemoSubmitInput {
  count?: number;
  types?: ClassifiedType[];
  all?: boolean;
}

export async function submitDemoCases(
  db: Db,
  scope: Scope,
  enqueue: (disputeId: string) => Promise<void>,
  input: DemoSubmitInput,
  now: () => number = Date.now,
) {
  const limit = input.all ? undefined : (input.count ?? DEFAULT_COUNT);
  const candidates = await listUnconsumedDemoCases(db, scope, { types: input.types, limit });

  const created: string[] = [];
  for (const demo of candidates) {
    const transaction = await getTransactionById(db, demo.transactionId);
    if (!transaction) continue;
    if (await findOpenDisputeForTransaction(db, scope, transaction.id)) continue;

    const createdAt = now();
    const id = newId(ID_PREFIXES.dispute, createdAt);
    await runAtomically(db, [
      disputeInsert(db, scope, {
        id,
        transactionId: transaction.id,
        customerId: transaction.customerId,
        reasonCode: demo.reasonCode,
        customerNotes: demo.customerNotes,
        amountMinor: transaction.amountMinor,
        status: 'queued',
        slaDueAt: createdAt + SLA_HOURS * MS_PER_HOUR,
        createdAt,
        updatedAt: createdAt,
      }),
      demoCaseConsumedUpdate(db, scope, demo.id, id),
    ]);
    created.push(id);
  }

  for (const id of created) {
    try {
      await enqueue(id);
    } catch {
      console.error(JSON.stringify({ level: 'error', msg: 'enqueue_failed', dispute_id: id }));
      await updateDispute(db, scope, id, { status: 'failed' }, now());
    }
  }

  return {
    created: created.length,
    dispute_ids: created,
    remaining: await countUnconsumedDemoCases(db, scope),
  };
}

export async function evaluateDemoCases(db: Db, scope: Scope) {
  const [rows, all] = await Promise.all([listDemoEvalRows(db, scope), listDemoCases(db, scope)]);
  return buildEvalReport(rows, all.length);
}
