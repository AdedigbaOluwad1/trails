import { z } from '@hono/zod-openapi';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const idString = z.string().regex(ID_PATTERN, 'Must be an identifier such as txn_01ABC');

export const transactionIdParams = z.object({
  transaction_id: idString.describe('ID of the transaction, from the dispute or another tool'),
});
