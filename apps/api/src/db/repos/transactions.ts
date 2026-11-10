import { and, count, desc, eq, gte, lt, lte, ne } from 'drizzle-orm';
import type { Db } from '../client';
import {
  customers,
  devices,
  bankLedgerEntries,
  merchants,
  settlements,
  transactions,
} from '../schema';

export async function getTransactionById(db: Db, id: string) {
  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  return rows[0];
}

export async function getTransactionByReference(db: Db, reference: string) {
  const rows = await db
    .select()
    .from(transactions)
    .where(eq(transactions.reference, reference))
    .limit(1);
  return rows[0];
}

export async function getCustomerById(db: Db, id: string) {
  const rows = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
  return rows[0];
}

export async function getMerchantById(db: Db, id: string) {
  const rows = await db.select().from(merchants).where(eq(merchants.id, id)).limit(1);
  return rows[0];
}

export async function getDeviceById(db: Db, id: string) {
  const rows = await db.select().from(devices).where(eq(devices.id, id)).limit(1);
  return rows[0];
}

export async function listLedgerEntries(db: Db, transactionId: string) {
  return db
    .select()
    .from(bankLedgerEntries)
    .where(eq(bankLedgerEntries.transactionId, transactionId))
    .orderBy(bankLedgerEntries.postedAt, bankLedgerEntries.id);
}

export async function getSettlement(db: Db, transactionId: string) {
  const rows = await db
    .select()
    .from(settlements)
    .where(eq(settlements.transactionId, transactionId))
    .limit(1);
  return rows[0];
}

export async function listCustomerTransactions(
  db: Db,
  customerId: string,
  opts: { before?: number; limit?: number } = {},
) {
  const filters = [eq(transactions.customerId, customerId)];
  if (opts.before !== undefined) filters.push(lte(transactions.createdAt, opts.before));
  return db
    .select()
    .from(transactions)
    .where(and(...filters))
    .orderBy(desc(transactions.createdAt))
    .limit(Math.min(100, opts.limit ?? 20));
}

export async function listCustomerDevices(db: Db, customerId: string) {
  return db.select().from(devices).where(eq(devices.customerId, customerId));
}

export async function findSimilarTransactions(
  db: Db,
  q: {
    merchantId: string;
    amountMinor: number;
    customerId: string;
    around: number;
    windowMs: number;
    excludeId: string;
  },
) {
  return db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.customerId, q.customerId),
        eq(transactions.merchantId, q.merchantId),
        eq(transactions.amountMinor, q.amountMinor),
        gte(transactions.createdAt, q.around - q.windowMs),
        lte(transactions.createdAt, q.around + q.windowMs),
        ne(transactions.id, q.excludeId),
      ),
    )
    .orderBy(transactions.createdAt);
}

export async function listCustomerTransactionsSince(
  db: Db,
  customerId: string,
  since: number,
  until: number,
) {
  return db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.customerId, customerId),
        gte(transactions.createdAt, since),
        lte(transactions.createdAt, until),
      ),
    )
    .orderBy(desc(transactions.createdAt));
}

export async function listCustomerHistory(
  db: Db,
  customerId: string,
  since: number,
  until: number,
  limit: number,
) {
  return db
    .select({
      id: transactions.id,
      amountMinor: transactions.amountMinor,
      merchantName: merchants.name,
      counterpartyName: transactions.counterpartyName,
      channel: transactions.channel,
      city: transactions.city,
      status: transactions.status,
      createdAt: transactions.createdAt,
    })
    .from(transactions)
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .where(
      and(
        eq(transactions.customerId, customerId),
        gte(transactions.createdAt, since),
        lte(transactions.createdAt, until),
      ),
    )
    .orderBy(desc(transactions.createdAt), desc(transactions.id))
    .limit(limit);
}

export async function countPriorPurchases(
  db: Db,
  customerId: string,
  merchantId: string,
  before: number,
  excludeId: string,
) {
  const rows = await db
    .select({ total: count() })
    .from(transactions)
    .where(
      and(
        eq(transactions.customerId, customerId),
        eq(transactions.merchantId, merchantId),
        eq(transactions.status, 'successful'),
        lt(transactions.createdAt, before),
        ne(transactions.id, excludeId),
      ),
    );
  return rows[0]?.total ?? 0;
}

export async function listTransactionsAround(
  db: Db,
  customerId: string,
  around: number,
  windowMs: number,
  excludeId: string,
) {
  return db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.customerId, customerId),
        gte(transactions.createdAt, around - windowMs),
        lte(transactions.createdAt, around + windowMs),
        ne(transactions.id, excludeId),
      ),
    )
    .orderBy(transactions.createdAt)
    .limit(200);
}
