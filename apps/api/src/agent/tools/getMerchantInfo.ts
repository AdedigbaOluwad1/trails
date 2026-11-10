import { z } from '@hono/zod-openapi';
import { countPriorPurchases, getMerchantById } from '../../db/repos/transactions';
import { untrusted } from './mask';
import { idString } from './schemas';
import { ToolError, defineTool } from './types';

export const getMerchantInfo = defineTool({
  name: 'get_merchant_info',
  description:
    'Get merchant details: name, category, dispute rate in basis points, whether it is flagged, and how many earlier successful purchases this customer made there.',
  params: z.object({ merchant_id: idString.describe('Merchant ID from get_transaction') }),
  async run(ctx, params) {
    const merchant = await getMerchantById(ctx.db, params.merchant_id);
    if (!merchant) throw new ToolError('Merchant not found');
    const prior = await countPriorPurchases(
      ctx.db,
      ctx.customerId,
      merchant.id,
      Number.MAX_SAFE_INTEGER,
      ctx.transactionId,
    );
    return {
      merchant_id: merchant.id,
      name: untrusted(merchant.name),
      category: merchant.category,
      country: merchant.country,
      dispute_rate_bps: merchant.disputeRateBps,
      flagged: merchant.flagged,
      customer_prior_purchase_count: prior,
    };
  },
});
