import { getSettlement } from '../../db/repos/transactions';
import { transactionIdParams } from './schemas';
import { loadScopedTransaction } from './scope';
import { defineTool } from './types';

export const getSettlementStatus = defineTool({
  name: 'get_settlement_status',
  description:
    'Get the settlement status of the transaction: settled, failed, pending or not applicable, the failure reason, and how many minutes old the transaction is.',
  params: transactionIdParams,
  async run(ctx, params) {
    const txn = await loadScopedTransaction(ctx, params.transaction_id);
    const settlement = await getSettlement(ctx.db, txn.id);
    return {
      transaction_id: txn.id,
      status: settlement?.status ?? 'not_found',
      failure_reason: settlement?.failureReason ?? null,
      settled_at: settlement?.settledAt ?? null,
      age_minutes: Math.max(0, Math.round((ctx.now - txn.createdAt) / 60_000)),
    };
  },
});
