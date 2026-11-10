import { z } from '@hono/zod-openapi';
import { listTransactionsAround } from '../../db/repos/transactions';
import { transactionIdParams } from './schemas';
import { loadScopedTransaction } from './scope';
import { defineTool } from './types';

const MAX_ROWS = 20;

export const findRelatedTransactions = defineTool({
  name: 'find_related_transactions',
  description:
    'Find other transactions by the same customer close in time that share the merchant, the counterparty or the amount. Use it to spot duplicate charges. Each result says whether it came before or after the disputed one.',
  params: transactionIdParams.extend({
    window_minutes: z
      .number()
      .int()
      .min(1)
      .max(1440)
      .default(30)
      .describe('Look this many minutes before and after the transaction'),
  }),
  async run(ctx, params) {
    const txn = await loadScopedTransaction(ctx, params.transaction_id);
    const candidates = await listTransactionsAround(
      ctx.db,
      txn.customerId,
      txn.createdAt,
      params.window_minutes * 60_000,
      txn.id,
    );

    const related = candidates
      .map((other) => {
        const sameAmount = other.amountMinor === txn.amountMinor;
        const sameMerchant = txn.merchantId !== null && other.merchantId === txn.merchantId;
        const sameCounterparty =
          txn.counterpartyName !== null && other.counterpartyName === txn.counterpartyName;
        return {
          transaction_id: other.id,
          amount_minor: other.amountMinor,
          status: other.status,
          created_at: other.createdAt,
          same_amount: sameAmount,
          same_merchant: sameMerchant || sameCounterparty,
          seconds_apart: Math.abs(Math.round((other.createdAt - txn.createdAt) / 1000)),
          relation: other.createdAt < txn.createdAt ? 'before' : 'after',
        };
      })
      .filter((row) => row.same_amount || row.same_merchant);

    return {
      transaction_id: txn.id,
      window_minutes: params.window_minutes,
      related: related.slice(0, MAX_ROWS),
    };
  },
});
