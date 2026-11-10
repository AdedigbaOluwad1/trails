import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { ClassifiedType, DisputeStatus } from '@trails/shared';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { customers, disputes, investigations, transactions } from '../schema';

export type NewDispute = Omit<typeof disputes.$inferInsert, 'workspaceId'>;
export type DisputeRow = typeof disputes.$inferSelect;

export const DISPUTE_SORT_FIELDS = [
  'created_at',
  'updated_at',
  'sla_due_at',
  'amount_minor',
  'confidence',
  'priority',
] as const;
export type DisputeSortField = (typeof DISPUTE_SORT_FIELDS)[number];

export interface ListDisputesQuery {
  status?: DisputeStatus[];
  type?: ClassifiedType[];
  q?: string;
  sort?: DisputeSortField;
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export type DisputePatch = Partial<
  Pick<DisputeRow, 'status' | 'classifiedType' | 'resolutionAction' | 'resolvedBy' | 'resolvedAt'>
>;

const STATUS_PRIORITY = sql`case ${disputes.status}
  when 'awaiting_review' then 0
  when 'escalated' then 1
  when 'failed' then 2
  when 'investigating' then 3
  when 'queued' then 4
  when 'resolved' then 5
  else 6 end`;

const latestInvestigationJoin = and(
  eq(investigations.disputeId, disputes.id),
  eq(
    investigations.attempt,
    sql`(select max(i2.attempt) from investigations i2 where i2.dispute_id = ${disputes.id})`,
  ),
);

export async function insertDispute(db: Db, scope: Scope, row: NewDispute) {
  await db.insert(disputes).values({ ...row, workspaceId: scope.workspaceId });
}

export async function getDisputeById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(disputes)
    .where(and(eq(disputes.workspaceId, scope.workspaceId), eq(disputes.id, id)))
    .limit(1);
  return rows[0];
}

export async function findOpenDisputeForTransaction(db: Db, scope: Scope, transactionId: string) {
  const rows = await db
    .select()
    .from(disputes)
    .where(
      and(
        eq(disputes.workspaceId, scope.workspaceId),
        eq(disputes.transactionId, transactionId),
        notInArray(disputes.status, ['resolved', 'rejected']),
      ),
    )
    .limit(1);
  return rows[0];
}

export async function updateDispute(
  db: Db,
  scope: Scope,
  id: string,
  patch: DisputePatch,
  now: number,
) {
  await db
    .update(disputes)
    .set({ ...patch, updatedAt: now })
    .where(and(eq(disputes.workspaceId, scope.workspaceId), eq(disputes.id, id)));
}

export async function listDisputes(db: Db, scope: Scope, query: ListDisputesQuery = {}) {
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));

  const filters: SQL[] = [eq(disputes.workspaceId, scope.workspaceId)];
  if (query.status?.length) filters.push(inArray(disputes.status, query.status));
  if (query.type?.length) filters.push(inArray(disputes.classifiedType, query.type));
  if (query.q?.trim()) {
    const pattern = `%${query.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = or(
      sql`${disputes.id} like ${pattern} escape '\\'`,
      sql`${transactions.reference} like ${pattern} escape '\\'`,
      sql`${customers.fullName} like ${pattern} escape '\\'`,
    );
    if (match) filters.push(match);
  }
  const where = filters.length ? and(...filters) : undefined;

  const direction = query.order === 'asc' ? asc : desc;
  const orderBy: SQL[] = [];
  switch (query.sort ?? 'created_at') {
    case 'sla_due_at':
      orderBy.push(direction(disputes.slaDueAt));
      break;
    case 'updated_at':
      orderBy.push(direction(disputes.updatedAt));
      break;
    case 'priority':
      orderBy.push(direction(STATUS_PRIORITY), direction(disputes.slaDueAt));
      break;
    case 'amount_minor':
      orderBy.push(direction(disputes.amountMinor));
      break;
    case 'confidence':
      orderBy.push(sql`${investigations.confidence} is null`, direction(investigations.confidence));
      break;
    default:
      orderBy.push(direction(disputes.createdAt));
  }
  orderBy.push(desc(disputes.id));

  const items = await db
    .select({
      id: disputes.id,
      transactionId: disputes.transactionId,
      transactionReference: transactions.reference,
      customerId: disputes.customerId,
      customerName: customers.fullName,
      reasonCode: disputes.reasonCode,
      amountMinor: disputes.amountMinor,
      status: disputes.status,
      classifiedType: disputes.classifiedType,
      resolutionAction: disputes.resolutionAction,
      resolvedBy: disputes.resolvedBy,
      slaDueAt: disputes.slaDueAt,
      createdAt: disputes.createdAt,
      updatedAt: disputes.updatedAt,
      confidence: investigations.confidence,
      fraudSuspected: investigations.fraudSuspected,
      policyDisposition: investigations.policyDisposition,
    })
    .from(disputes)
    .innerJoin(transactions, eq(transactions.id, disputes.transactionId))
    .innerJoin(customers, eq(customers.id, disputes.customerId))
    .leftJoin(investigations, latestInvestigationJoin)
    .where(where)
    .orderBy(...orderBy)
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const totalRows = await db
    .select({ total: count() })
    .from(disputes)
    .innerJoin(transactions, eq(transactions.id, disputes.transactionId))
    .innerJoin(customers, eq(customers.id, disputes.customerId))
    .where(where);

  return { items, total: totalRows[0]?.total ?? 0, page, pageSize };
}

export async function countCustomerDisputesSince(
  db: Db,
  scope: Scope,
  customerId: string,
  since: number,
) {
  const rows = await db
    .select({ total: count() })
    .from(disputes)
    .where(
      and(
        eq(disputes.workspaceId, scope.workspaceId),
        eq(disputes.customerId, customerId),
        gte(disputes.createdAt, since),
      ),
    );
  return rows[0]?.total ?? 0;
}
