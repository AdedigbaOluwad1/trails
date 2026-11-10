import { MS_PER_HOUR } from '@trails/shared';
import { countCustomerDisputesSince } from '../../db/repos/disputes';
import { getCustomerById, listCustomerTransactionsSince } from '../../db/repos/transactions';
import { idString } from './schemas';
import { assertOwnCustomer } from './scope';
import { ToolError, defineTool } from './types';
import { z } from '@hono/zod-openapi';

const WINDOW_DAYS = 90;
const MS_PER_DAY = 24 * MS_PER_HOUR;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

export const getCustomerProfile = defineTool({
  name: 'get_customer_profile',
  description:
    'Get the customer profile: segment, risk profile, account age, home city, disputes in the last 90 days, typical transaction amount (median of the last 90 days, excluding the disputed transaction) and most used channels.',
  params: z.object({ customer_id: idString.describe('ID of the customer on the dispute') }),
  async run(ctx, params) {
    assertOwnCustomer(ctx, params.customer_id);
    const customer = await getCustomerById(ctx.db, params.customer_id);
    if (!customer) throw new ToolError('Customer not found for this dispute');

    const since = ctx.now - WINDOW_DAYS * MS_PER_DAY;
    const [history, disputeCount] = await Promise.all([
      listCustomerTransactionsSince(ctx.db, customer.id, since, ctx.now),
      countCustomerDisputesSince(ctx.db, ctx.scope, customer.id, since),
    ]);
    const others = history.filter((t) => t.id !== ctx.transactionId);
    const successful = others.filter((t) => t.status === 'successful');

    const channelCounts = new Map<string, number>();
    for (const t of others) channelCounts.set(t.channel, (channelCounts.get(t.channel) ?? 0) + 1);

    return {
      customer_id: customer.id,
      segment: customer.segment,
      risk_profile: customer.riskProfile,
      account_age_days: customer.accountAgeDays,
      home_city: customer.homeCity,
      dispute_count_90d: disputeCount,
      typical_amount_minor: median(successful.map((t) => t.amountMinor)),
      transactions_90d: others.length,
      common_channels: [...channelCounts]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([channel]) => channel),
    };
  },
});
