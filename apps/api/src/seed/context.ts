import { ID_PREFIXES, MS_PER_HOUR, type IdPrefix } from '@trails/shared';
import { newId } from '../db/ids';
import type {
  accessEvents,
  customers,
  demoCases,
  devices,
  bankLedgerEntries,
  merchants,
  settlements,
  staff,
  transactions,
} from '../db/schema';
import type { Rng } from './prng';

export const MS_PER_DAY = 24 * MS_PER_HOUR;
export const MS_PER_MINUTE = 60_000;

export interface SeedData {
  customers: (typeof customers.$inferInsert)[];
  merchants: (typeof merchants.$inferInsert)[];
  devices: (typeof devices.$inferInsert)[];
  transactions: (typeof transactions.$inferInsert)[];
  ledgerEntries: (typeof bankLedgerEntries.$inferInsert)[];
  settlements: (typeof settlements.$inferInsert)[];
  demoCases: (typeof demoCases.$inferInsert)[];
  staff: (typeof staff.$inferInsert)[];
  accessEvents: (typeof accessEvents.$inferInsert)[];
}

export interface CustomerProfile {
  id: string;
  homeCity: string;
  baseAmountMinor: number;
  accountLast4: string;
  trustedDeviceId: string;
  favoriteMerchantIds: string[];
}

export interface SeedContext {
  rng: Rng;
  now: number;
  data: SeedData;
  profiles: CustomerProfile[];
  merchantIds: { id: string; flagged: boolean }[];
}

export function nextId(ctx: SeedContext, prefix: IdPrefix, at: number): string {
  return newId(prefix, at, ctx.rng.bytes);
}

export function nairaToKobo(naira: number): number {
  return Math.round(naira) * 100;
}

export interface TxnInput {
  customer: CustomerProfile;
  at: number;
  amountMinor: number;
  type: 'card_payment' | 'transfer' | 'pos' | 'web';
  channel: 'mobile' | 'web' | 'pos' | 'atm' | 'ussd';
  status: 'successful' | 'failed' | 'pending' | 'reversed';
  merchantId?: string | null;
  counterpartyName?: string | null;
  counterpartyBank?: string | null;
  deviceId?: string | null;
  city?: string;
  ipCountry?: string;
  memo: string;
  settlement: { status: 'settled' } | { status: 'failed'; reason: string } | { status: 'pending' };
}

let referenceCounter = 0;

export function addTransaction(ctx: SeedContext, input: TxnInput): string {
  const id = nextId(ctx, ID_PREFIXES.transaction, input.at);
  referenceCounter += 1;
  const reference = `TRX${String(ctx.rng.int(100000, 999999))}${String(referenceCounter).padStart(4, '0')}`;
  ctx.data.transactions.push({
    id,
    reference,
    customerId: input.customer.id,
    merchantId: input.merchantId ?? null,
    counterpartyName: input.counterpartyName ?? null,
    counterpartyBank: input.counterpartyBank ?? null,
    type: input.type,
    channel: input.channel,
    amountMinor: input.amountMinor,
    currency: 'NGN',
    status: input.status,
    deviceId: input.deviceId ?? null,
    city: input.city ?? input.customer.homeCity,
    ipCountry: input.ipCountry ?? 'NG',
    createdAt: input.at,
  });
  ctx.data.ledgerEntries.push({
    id: nextId(ctx, ID_PREFIXES.ledgerEntry, input.at),
    transactionId: id,
    entryType: 'debit',
    accountRef: `****${input.customer.accountLast4}`,
    amountMinor: input.amountMinor,
    memo: input.memo,
    postedAt: input.at + ctx.rng.int(1, 20) * 1000,
  });
  const settlementAt = input.at + ctx.rng.int(20, 90) * MS_PER_MINUTE;
  ctx.data.settlements.push({
    id: nextId(ctx, ID_PREFIXES.settlement, input.at),
    transactionId: id,
    status: input.settlement.status,
    failureReason: input.settlement.status === 'failed' ? input.settlement.reason : null,
    settledAt: input.settlement.status === 'settled' ? settlementAt : null,
    updatedAt: settlementAt,
  });
  return id;
}

export function resetReferenceCounter() {
  referenceCounter = 0;
}
