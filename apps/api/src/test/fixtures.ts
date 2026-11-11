import { desc, eq } from 'drizzle-orm';
import {
  customers,
  disputes,
  investigations,
  ledgerEntries,
  merchants,
  transactions,
  workspaces,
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

export function addWorkspace(db: Db, id: string) {
  db.insert(workspaces)
    .values({ id, name: id, slug: id, createdAt: T0, updatedAt: T0 })
    .onConflictDoNothing()
    .run();
}

export interface StepOverrides {
  id?: string;
  workspaceId?: string;
  kind?: 'model' | 'tool' | 'system';
  toolName?: string | null;
  inputJson?: string;
  outputJson?: string;
  latencyMs?: number;
  prevHash?: string;
  hash?: string;
  createdAt?: number;
}

const STEP_KINDS = { model: 'model', tool: 'tool_result', system: 'system' } as const;

export function addStep(
  db: Db,
  investigationId: string,
  seq: number,
  overrides: StepOverrides = {},
) {
  const workspaceId = overrides.workspaceId ?? 'ws_demo';
  addWorkspace(db, workspaceId);
  const last = db
    .select({ wsSeq: ledgerEntries.wsSeq })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.workspaceId, workspaceId))
    .orderBy(desc(ledgerEntries.wsSeq))
    .limit(1)
    .all()[0];
  const kind = overrides.kind ?? 'tool';
  db.insert(ledgerEntries)
    .values({
      id: overrides.id ?? `stp_${investigationId}_${seq}`,
      workspaceId,
      investigationId,
      wsSeq: (last?.wsSeq ?? 0) + 1,
      kind: STEP_KINDS[kind],
      tool: overrides.toolName === undefined ? 'get_ledger_entries' : overrides.toolName,
      inputJson: overrides.inputJson ?? '{"transaction_id":"txn_1"}',
      outputJson: overrides.outputJson ?? '{"ok":true,"data":[{"id":"led_1"}]}',
      inputHash: 'i'.repeat(64),
      outputHash: 'o'.repeat(64),
      payloadHash: 'p'.repeat(64),
      prevHash: '0'.repeat(64),
      wsPrevHash: overrides.prevHash ?? 'p'.repeat(64),
      hash: overrides.hash ?? `h${seq}`,
      latencyMs: overrides.latencyMs ?? 12,
      createdAt: overrides.createdAt ?? T0 + seq,
    })
    .run();
}
