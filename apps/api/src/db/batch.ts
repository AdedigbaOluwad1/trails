import type { Db } from './client';

interface BatchCapable {
  batch(statements: [unknown, ...unknown[]]): Promise<unknown>;
}

interface TransactionCapable {
  transaction(run: () => void): unknown;
}

export function hasBatch(db: Db): db is Db & BatchCapable {
  return typeof (db as unknown as Partial<BatchCapable>).batch === 'function';
}

export async function runAtomically(db: Db, statements: PromiseLike<unknown>[]): Promise<void> {
  if (statements.length === 0) return;
  if (hasBatch(db)) {
    await db.batch(statements as [unknown, ...unknown[]]);
    return;
  }
  (db as unknown as TransactionCapable).transaction(() => {
    for (const statement of statements) (statement as unknown as { run(): unknown }).run();
  });
}
