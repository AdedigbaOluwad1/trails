import { listLedgerEntries } from '../../db/repos/transactions';
import { maskAccount, untrusted } from './mask';
import { transactionIdParams } from './schemas';
import { loadScopedTransaction } from './scope';
import { defineTool } from './types';

export const getLedgerEntries = defineTool({
  name: 'get_ledger_entries',
  description:
    'List the ledger entries for the transaction (debit, credit, reversal, refund) with amounts and masked account references.',
  params: transactionIdParams,
  async run(ctx, params) {
    const txn = await loadScopedTransaction(ctx, params.transaction_id);
    const entries = await listLedgerEntries(ctx.db, txn.id);
    return {
      transaction_id: txn.id,
      entries: entries.slice(0, 20).map((entry) => ({
        entry_id: entry.id,
        entry_type: entry.entryType,
        account_ref: maskAccount(entry.accountRef),
        amount_minor: entry.amountMinor,
        memo: untrusted(entry.memo),
        posted_at: entry.postedAt,
      })),
      summary: {
        has_debit: entries.some((e) => e.entryType === 'debit'),
        has_credit_or_reversal: entries.some((e) =>
          ['credit', 'reversal', 'refund'].includes(e.entryType),
        ),
      },
    };
  },
});
