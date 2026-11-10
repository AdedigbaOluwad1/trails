import {
  ID_PREFIXES,
  type DisputeStatus,
  type ResolutionAction,
  type Resolver,
} from '@trails/shared';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { newId } from '../db/ids';
import { getDisputeById } from '../db/repos/disputes';
import {
  disputeResolutionUpdate,
  ledgerEntryInsert,
  transactionStatusUpdate,
} from '../db/repos/resolution';
import {
  findSimilarTransactions,
  getTransactionById,
  listLedgerEntries,
} from '../db/repos/transactions';

export class ExecutionError extends Error {
  constructor(
    readonly code: 'dispute_not_found' | 'transaction_not_found' | 'no_duplicate_pair',
    message: string,
  ) {
    super(message);
    this.name = 'ExecutionError';
  }
}

export interface ExecuteInput {
  db: Db;
  scope: Scope;
  disputeId: string;
  action: ResolutionAction;
  actor: Resolver;
  duplicateWindowMinutes?: number;
  now?: number;
  extraStatements?: PromiseLike<unknown>[];
}

export interface ExecutionResult {
  applied: boolean;
  status: DisputeStatus;
  action: ResolutionAction | null;
  transactionId: string | null;
  ledgerEntryId: string | null;
  skipped: 'already_final' | 'entry_exists' | null;
}

const DEFAULT_DUPLICATE_WINDOW_MINUTES = 10;
const FALLBACK_ACCOUNT_REF = '****0000';

export async function executeResolution(input: ExecuteInput): Promise<ExecutionResult> {
  const { db, scope, disputeId, action, actor } = input;
  const now = input.now ?? Date.now();

  const dispute = await getDisputeById(db, scope, disputeId);
  if (!dispute) throw new ExecutionError('dispute_not_found', `Dispute ${disputeId} was not found`);

  if (dispute.status === 'resolved' || dispute.status === 'rejected') {
    return {
      applied: false,
      status: dispute.status,
      action: dispute.resolutionAction,
      transactionId: null,
      ledgerEntryId: null,
      skipped: 'already_final',
    };
  }

  const finalStatus: DisputeStatus = action === 'none' ? 'rejected' : 'resolved';
  const statements: PromiseLike<unknown>[] = [];
  let targetTransactionId: string | null = null;
  let ledgerEntryId: string | null = null;
  let skipped: ExecutionResult['skipped'] = null;

  if (action !== 'none') {
    const disputed = await getTransactionById(db, dispute.transactionId);
    if (!disputed) {
      throw new ExecutionError('transaction_not_found', 'The disputed transaction was not found');
    }

    const target =
      action === 'reverse_debit'
        ? disputed
        : await findLaterDuplicate(
            db,
            disputed,
            input.duplicateWindowMinutes ?? DEFAULT_DUPLICATE_WINDOW_MINUTES,
          );
    targetTransactionId = target.id;

    const entryType = action === 'reverse_debit' ? 'reversal' : 'refund';
    const entries = await listLedgerEntries(db, target.id);
    const existing = entries.find((entry) => entry.entryType === entryType);

    if (existing) {
      skipped = 'entry_exists';
      ledgerEntryId = existing.id;
    } else {
      const debit = entries.find((entry) => entry.entryType === 'debit');
      ledgerEntryId = newId(ID_PREFIXES.ledgerEntry, now);
      statements.push(
        ledgerEntryInsert(db, {
          id: ledgerEntryId,
          transactionId: target.id,
          entryType,
          accountRef: debit?.accountRef ?? FALLBACK_ACCOUNT_REF,
          amountMinor: target.amountMinor,
          memo:
            action === 'reverse_debit'
              ? `REVERSAL OF ${target.reference}`
              : `REFUND OF DUPLICATE ${target.reference}`,
          postedAt: now,
        }),
      );
    }
    statements.push(transactionStatusUpdate(db, target.id, 'reversed'));
  }

  statements.push(
    disputeResolutionUpdate(db, scope, disputeId, {
      status: finalStatus,
      action,
      resolvedBy: actor,
      now,
    }),
  );
  statements.push(...(input.extraStatements ?? []));
  await runAtomically(db, statements);

  return {
    applied: true,
    status: finalStatus,
    action,
    transactionId: targetTransactionId,
    ledgerEntryId,
    skipped,
  };
}

async function findLaterDuplicate(
  db: Db,
  disputed: NonNullable<Awaited<ReturnType<typeof getTransactionById>>>,
  windowMinutes: number,
) {
  if (!disputed.merchantId) {
    throw new ExecutionError(
      'no_duplicate_pair',
      'The transaction has no merchant to match a duplicate',
    );
  }
  const matches = await findSimilarTransactions(db, {
    merchantId: disputed.merchantId,
    amountMinor: disputed.amountMinor,
    customerId: disputed.customerId,
    around: disputed.createdAt,
    windowMs: windowMinutes * 60_000,
    excludeId: disputed.id,
  });
  const pair = [
    disputed,
    ...matches.filter((m) => m.status === 'successful' || m.status === 'reversed'),
  ];
  if (pair.length < 2) {
    throw new ExecutionError('no_duplicate_pair', 'No matching duplicate transaction was found');
  }
  return pair.reduce((latest, candidate) =>
    candidate.createdAt > latest.createdAt ||
    (candidate.createdAt === latest.createdAt && candidate.id > latest.id)
      ? candidate
      : latest,
  );
}
