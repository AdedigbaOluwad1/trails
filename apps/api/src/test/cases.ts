import { eq } from 'drizzle-orm';
import type { CaseState, Resolver } from '@trails/shared';
import { DEMO_SCOPE } from '../db/scope';
import { cases, investigations } from '../db/schema';
import { createCase } from '../services/cases';
import { importPack } from '../services/packs';
import type { createTestDb } from './db';

type Db = ReturnType<typeof createTestDb>['db'];

export interface CaseSpec {
  n: number;
  state?: CaseState;
  amountMinor?: number;
  createdAt: number;
  updatedAt?: number;
  dueAt: number;
  resolvedBy?: Resolver;
  resolvedAt?: number;
}

export async function seedPackCases(db: Db, now: number, specs: CaseSpec[]) {
  await importPack(
    { db, scope: DEMO_SCOPE, actor: 'ada@bank.example', now: () => now },
    'payment-not-credited',
    {},
  );
  const ids: string[] = [];
  for (const spec of specs) {
    const created = await createCase(
      { db, scope: DEMO_SCOPE, now: () => spec.createdAt },
      {
        caseType: 'payment-not-credited',
        idempotencyKey: `key-${spec.n}-aaaaaaaa`,
        externalRef: `TXN-${spec.n}`,
        intake: {
          transaction_id: `txn_${spec.n}`,
          customer_id: 'cus_1',
          amount_minor: spec.amountMinor ?? 100_000,
          reason_code: 'failed_transfer',
        },
      },
    );
    await db
      .update(cases)
      .set({
        state: spec.state ?? 'queued',
        dueAt: spec.dueAt,
        updatedAt: spec.updatedAt ?? spec.createdAt,
        resolvedBy: spec.resolvedBy ?? null,
        resolvedAt: spec.resolvedAt ?? null,
      })
      .where(eq(cases.id, created.id));
    ids.push(created.id);
  }
  return ids;
}

export async function seedInvestigation(
  db: Db,
  id: string,
  caseId: string,
  overrides: Partial<typeof investigations.$inferInsert> = {},
) {
  const [row] = await db.select().from(cases).where(eq(cases.id, caseId));
  await db.insert(investigations).values({
    id,
    workspaceId: DEMO_SCOPE.workspaceId,
    caseId,
    caseTypeVersionId: row?.caseTypeVersionId ?? null,
    profile: 'onprem',
    model: 'm',
    startedAt: 1,
    ...overrides,
  });
}
