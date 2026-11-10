import { getMerchantById } from '../../db/repos/transactions';
import { isoTime, maskName, untrusted } from './mask';
import { transactionIdParams } from './schemas';
import { loadScopedTransaction } from './scope';
import { defineTool } from './types';

export const getTransaction = defineTool({
  name: 'get_transaction',
  description:
    'Get the disputed transaction: reference, type, channel, amount in kobo, status, merchant or counterparty, city, IP country, device and time. Always call this first.',
  params: transactionIdParams,
  async run(ctx, params) {
    const txn = await loadScopedTransaction(ctx, params.transaction_id);
    const merchant = txn.merchantId ? await getMerchantById(ctx.db, txn.merchantId) : undefined;
    return {
      transaction_id: txn.id,
      reference: txn.reference,
      type: txn.type,
      channel: txn.channel,
      amount_minor: txn.amountMinor,
      currency: txn.currency,
      status: txn.status,
      merchant: merchant
        ? {
            merchant_id: merchant.id,
            name: untrusted(merchant.name),
            category: merchant.category,
            flagged: merchant.flagged,
          }
        : null,
      counterparty: txn.counterpartyName
        ? { name: untrusted(maskName(txn.counterpartyName)), bank: txn.counterpartyBank }
        : null,
      city: txn.city,
      ip_country: txn.ipCountry,
      device_id: txn.deviceId,
      created_at: txn.createdAt,
      created_at_iso: isoTime(txn.createdAt),
    };
  },
});
