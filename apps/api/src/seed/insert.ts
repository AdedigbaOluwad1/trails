import { getTableColumns } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { hasBatch } from '../db/batch';
import type { Db } from '../db/client';
import {
  customers,
  demoCases,
  devices,
  bankLedgerEntries,
  merchants,
  settlements,
  staff,
  accessEvents,
  transactions,
} from '../db/schema';
import type { SeedData } from './context';

const MAX_BOUND_PARAMETERS = 100;
const STATEMENTS_PER_BATCH = 50;

function chunkInserts<T extends SQLiteTable>(db: Db, table: T, rows: T['$inferInsert'][]) {
  if (rows.length === 0) return [];
  const columns = Object.keys(getTableColumns(table)).length;
  const perStatement = Math.max(1, Math.floor(MAX_BOUND_PARAMETERS / columns));
  const statements: PromiseLike<unknown>[] = [];
  for (let i = 0; i < rows.length; i += perStatement) {
    statements.push(db.insert(table).values(rows.slice(i, i + perStatement)));
  }
  return statements;
}

export async function insertSeed(db: Db, data: SeedData): Promise<void> {
  const statements = [
    ...chunkInserts(db, customers, data.customers),
    ...chunkInserts(db, merchants, data.merchants),
    ...chunkInserts(db, devices, data.devices),
    ...chunkInserts(db, transactions, data.transactions),
    ...chunkInserts(db, bankLedgerEntries, data.ledgerEntries),
    ...chunkInserts(db, settlements, data.settlements),
    ...chunkInserts(db, demoCases, data.demoCases),
    ...chunkInserts(db, staff, data.staff),
    ...chunkInserts(db, accessEvents, data.accessEvents),
  ];

  if (hasBatch(db)) {
    for (let i = 0; i < statements.length; i += STATEMENTS_PER_BATCH) {
      await db.batch(statements.slice(i, i + STATEMENTS_PER_BATCH) as [unknown, ...unknown[]]);
    }
    return;
  }
  for (const statement of statements) await statement;
}
