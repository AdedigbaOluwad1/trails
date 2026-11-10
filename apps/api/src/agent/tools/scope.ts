import { getTransactionById } from '../../db/repos/transactions';
import { ToolError, type ToolContext } from './types';

export async function loadScopedTransaction(ctx: ToolContext, transactionId: string) {
  const transaction = await getTransactionById(ctx.db, transactionId);
  if (!transaction || transaction.customerId !== ctx.customerId) {
    throw new ToolError('Transaction not found for this dispute');
  }
  return transaction;
}

export function assertOwnCustomer(ctx: ToolContext, customerId: string) {
  if (customerId !== ctx.customerId) throw new ToolError('Customer not found for this dispute');
}
