import { Hono } from 'hono';
import { MS_PER_HOUR } from '@trails/shared';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { countCustomerDisputesSince } from '../db/repos/disputes';
import {
  countPriorPurchases,
  getCustomerById,
  getDeviceById,
  getMerchantById,
  getSettlement,
  getTransactionById,
  listCustomerHistory,
  listCustomerTransactionsSince,
  listLedgerEntries,
  listTransactionsAround,
} from '../db/repos/transactions';

export const DEMO_BANK_HOST = 'demo-bank.example';
export const DEMO_BANK_BASE_URL = `https://${DEMO_BANK_HOST}/v1`;

const MS_PER_DAY = 24 * MS_PER_HOUR;
const WINDOW_DAYS = 90;
const MAX_HISTORY = 8;
const MAX_LEDGER = 4;
const MAX_RELATED = 5;

export interface DemoBankDeps {
  db: Db;
  scope: Scope;
  now?: () => number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

export function createDemoBank(deps: DemoBankDeps) {
  const { db, scope } = deps;
  const clock = () => (deps.now ?? Date.now)();
  const app = new Hono();

  const ownTransaction = async (id: string, customerId: string | undefined) => {
    const transaction = await getTransactionById(db, id);
    if (!transaction || !customerId || transaction.customerId !== customerId) return undefined;
    return transaction;
  };
  const notFound = (what: string) =>
    Response.json({ error: { code: 'not_found', message: `${what} not found` } }, { status: 404 });

  app.post('/v1/actions', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
    return Response.json({ received: true, id: body?.id ?? null }, { status: 202 });
  });

  app.get('/v1/transactions/:id', async (c) => {
    const txn = await ownTransaction(c.req.param('id'), c.req.query('customer_id'));
    if (!txn) return notFound('Transaction');
    const merchant = txn.merchantId ? await getMerchantById(db, txn.merchantId) : undefined;
    return c.json({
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
            name: merchant.name,
            category: merchant.category,
            flagged: merchant.flagged,
          }
        : null,
      counterparty: txn.counterpartyName
        ? { name: txn.counterpartyName, bank: txn.counterpartyBank }
        : null,
      city: txn.city,
      ip_country: txn.ipCountry,
      device_id: txn.deviceId,
      created_at: txn.createdAt,
    });
  });

  app.get('/v1/customers/:id/profile', async (c) => {
    const customerId = c.req.param('id');
    if (c.req.query('customer_id') !== customerId) return notFound('Customer');
    const customer = await getCustomerById(db, customerId);
    if (!customer) return notFound('Customer');
    const now = clock();
    const since = now - WINDOW_DAYS * MS_PER_DAY;
    const [history, disputeCount] = await Promise.all([
      listCustomerTransactionsSince(db, customer.id, since, now),
      countCustomerDisputesSince(db, scope, customer.id, since),
    ]);
    const excluded = c.req.query('transaction_id');
    const others = history.filter((t) => t.id !== excluded);
    const channelCounts = new Map<string, number>();
    for (const t of others) channelCounts.set(t.channel, (channelCounts.get(t.channel) ?? 0) + 1);
    const common = [...channelCounts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([channel]) => channel);
    return c.json({
      customer_id: customer.id,
      segment: customer.segment,
      risk_profile: customer.riskProfile,
      account_age_days: customer.accountAgeDays,
      home_city: customer.homeCity,
      dispute_count_90d: disputeCount,
      typical_amount_minor: median(
        others.filter((t) => t.status === 'successful').map((t) => t.amountMinor),
      ),
      transactions_90d: others.length,
      common_channels: common,
    });
  });

  app.get('/v1/customers/:id/history', async (c) => {
    const customerId = c.req.param('id');
    if (c.req.query('customer_id') !== customerId) return notFound('Customer');
    const now = clock();
    const rows = await listCustomerHistory(
      db,
      customerId,
      now - WINDOW_DAYS * MS_PER_DAY,
      now,
      MAX_HISTORY,
    );
    return c.json({
      transactions: rows.map((row) => ({
        transaction_id: row.id,
        amount_minor: row.amountMinor,
        merchant_name: row.merchantName ?? row.counterpartyName ?? null,
        channel: row.channel,
        city: row.city,
        status: row.status,
        created_at: row.createdAt,
      })),
    });
  });

  app.get('/v1/transactions/:id/ledger', async (c) => {
    const txn = await ownTransaction(c.req.param('id'), c.req.query('customer_id'));
    if (!txn) return notFound('Transaction');
    const entries = await listLedgerEntries(db, txn.id);
    return c.json({
      transaction_id: txn.id,
      entries: entries.slice(0, MAX_LEDGER).map((entry) => ({
        entry_id: entry.id,
        entry_type: entry.entryType,
        account_ref: entry.accountRef,
        amount_minor: entry.amountMinor,
        memo: entry.memo,
        posted_at: entry.postedAt,
      })),
      summary: {
        has_debit: entries.some((e) => e.entryType === 'debit'),
        has_credit_or_reversal: entries.some((e) =>
          ['credit', 'reversal', 'refund'].includes(e.entryType),
        ),
      },
    });
  });

  app.get('/v1/transactions/:id/settlement', async (c) => {
    const txn = await ownTransaction(c.req.param('id'), c.req.query('customer_id'));
    if (!txn) return notFound('Transaction');
    const settlement = await getSettlement(db, txn.id);
    return c.json({
      transaction_id: txn.id,
      status: settlement?.status ?? 'not_found',
      failure_reason: settlement?.failureReason ?? null,
      settled_at: settlement?.settledAt ?? null,
      age_minutes: Math.max(0, Math.round((clock() - txn.createdAt) / 60_000)),
    });
  });

  app.get('/v1/transactions/:id/device', async (c) => {
    const txn = await ownTransaction(c.req.param('id'), c.req.query('customer_id'));
    if (!txn) return notFound('Transaction');
    const [device, customer] = await Promise.all([
      txn.deviceId ? getDeviceById(db, txn.deviceId) : Promise.resolve(undefined),
      getCustomerById(db, txn.customerId),
    ]);
    return c.json({
      transaction_id: txn.id,
      device: device
        ? { device_id: device.id, trusted: device.trusted, first_seen_at: device.firstSeenAt }
        : null,
      device_first_seen_within_24h: device
        ? device.firstSeenAt >= txn.createdAt - 24 * MS_PER_HOUR
        : null,
      transaction_city: txn.city,
      home_city: customer?.homeCity ?? null,
      city_matches_home: customer ? customer.homeCity === txn.city : null,
      ip_country: txn.ipCountry,
    });
  });

  app.get('/v1/merchants/:id', async (c) => {
    const customerId = c.req.query('customer_id');
    const merchant = await getMerchantById(db, c.req.param('id'));
    if (!merchant || !customerId) return notFound('Merchant');
    const prior = await countPriorPurchases(
      db,
      customerId,
      merchant.id,
      Number.MAX_SAFE_INTEGER,
      c.req.query('transaction_id') ?? '',
    );
    return c.json({
      merchant_id: merchant.id,
      name: merchant.name,
      category: merchant.category,
      country: merchant.country,
      dispute_rate_bps: merchant.disputeRateBps,
      flagged: merchant.flagged,
      customer_prior_purchase_count: prior,
    });
  });

  app.get('/v1/transactions/:id/related', async (c) => {
    const txn = await ownTransaction(c.req.param('id'), c.req.query('customer_id'));
    if (!txn) return notFound('Transaction');
    const windowMinutes = Math.min(1440, Math.max(1, Number(c.req.query('window_minutes') ?? 30)));
    const candidates = await listTransactionsAround(
      db,
      txn.customerId,
      txn.createdAt,
      windowMinutes * 60_000,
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
    return c.json({
      transaction_id: txn.id,
      window_minutes: windowMinutes,
      related_count: related.length,
      related: related.slice(0, MAX_RELATED),
    });
  });

  return app;
}

export function createDemoFetch(app: Hono, passthrough: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.hostname !== DEMO_BANK_HOST) return passthrough(input, init);
    const headers = new Headers(init?.headers);
    return app.request(`${url.pathname}${url.search}`, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body,
    });
  }) as typeof fetch;
}
