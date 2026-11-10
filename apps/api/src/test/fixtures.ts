import {
  agentSteps,
  customers,
  disputes,
  investigations,
  merchants,
  transactions,
} from '../db/schema';

type Db = ReturnType<typeof import('./db').createTestDb>['db'];

export const T0 = 1_700_000_000_000;

export function seedBase(db: Db) {
  db.insert(customers)
    .values({
      id: 'cus_1',
      fullName: 'Ada Obi',
      phoneMasked: '****1234',
      segment: 'retail',
      accountAgeDays: 400,
      riskProfile: 'low',
      homeCity: 'Lagos',
      createdAt: T0,
    })
    .run();
  db.insert(merchants)
    .values({ id: 'mer_1', name: 'Shoprite', category: 'retail', country: 'NG', createdAt: T0 })
    .run();
}

export function addTransaction(
  db: Db,
  id: string,
  overrides: Partial<typeof transactions.$inferInsert> = {},
) {
  db.insert(transactions)
    .values({
      id,
      reference: `ref_${id}`,
      customerId: 'cus_1',
      merchantId: 'mer_1',
      type: 'card_payment',
      channel: 'pos',
      amountMinor: 250_000,
      currency: 'NGN',
      status: 'successful',
      city: 'Lagos',
      ipCountry: 'NG',
      createdAt: T0,
      ...overrides,
    })
    .run();
}

export function addDispute(
  db: Db,
  id: string,
  transactionId: string,
  overrides: Partial<typeof disputes.$inferInsert> = {},
) {
  db.insert(disputes)
    .values({
      id,
      transactionId,
      customerId: 'cus_1',
      reasonCode: 'duplicate',
      amountMinor: 250_000,
      status: 'queued',
      slaDueAt: T0 + 72 * 3_600_000,
      createdAt: T0,
      updatedAt: T0,
      ...overrides,
    })
    .run();
}

export function addInvestigation(
  db: Db,
  id: string,
  disputeId: string,
  overrides: Partial<typeof investigations.$inferInsert> = {},
) {
  db.insert(investigations)
    .values({ id, disputeId, profile: 'onprem', model: 'm', startedAt: T0, ...overrides })
    .run();
}

export function addStep(
  db: Db,
  investigationId: string,
  seq: number,
  overrides: Partial<typeof agentSteps.$inferInsert> = {},
) {
  db.insert(agentSteps)
    .values({
      id: `stp_${investigationId}_${seq}`,
      investigationId,
      seq,
      kind: 'tool',
      toolName: 'get_ledger_entries',
      inputJson: '{"transaction_id":"txn_1"}',
      outputJson: '{"ok":true,"data":[{"id":"led_1"}]}',
      latencyMs: 12,
      prevHash: 'p'.repeat(64),
      hash: `h${seq}`,
      createdAt: T0 + seq,
      ...overrides,
    })
    .run();
}
