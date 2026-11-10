import { z } from '@hono/zod-openapi';
import { MS_PER_HOUR } from '@trails/shared';
import { listCustomerHistory } from '../../db/repos/transactions';
import { maskName, untrusted } from './mask';
import { idString } from './schemas';
import { assertOwnCustomer } from './scope';
import { defineTool } from './types';

const MS_PER_DAY = 24 * MS_PER_HOUR;

export const getCustomerHistory = defineTool({
  name: 'get_customer_history',
  description:
    "List the customer's recent transactions, newest first: amount, merchant or counterparty, channel, city, status and time. Includes the disputed transaction.",
  params: z.object({
    customer_id: idString.describe('ID of the customer on the dispute'),
    days: z.number().int().min(1).max(365).default(90).describe('How many days back to look'),
    limit: z.number().int().min(1).max(50).default(20).describe('Maximum rows to return'),
  }),
  async run(ctx, params) {
    assertOwnCustomer(ctx, params.customer_id);
    const rows = await listCustomerHistory(
      ctx.db,
      params.customer_id,
      ctx.now - params.days * MS_PER_DAY,
      ctx.now,
      params.limit,
    );
    return {
      transactions: rows.map((row) => ({
        transaction_id: row.id,
        amount_minor: row.amountMinor,
        merchant_name: untrusted(
          row.merchantName ?? (row.counterpartyName ? maskName(row.counterpartyName) : null),
        ),
        channel: row.channel,
        city: row.city,
        status: row.status,
        created_at: row.createdAt,
      })),
    };
  },
});
