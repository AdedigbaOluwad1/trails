import type { Db } from '../db/client';
import { listInvestigationEntries } from '../db/repos/ledger';
import type { Scope } from '../db/scope';
import { checkEntryLink, checkStoredEntry } from './verify';

export interface ChainVerification {
  valid: boolean;
  checked: number;
  broken_at_seq?: number;
}

export async function verifyInvestigationChain(
  db: Db,
  scope: Scope,
  investigationId: string,
): Promise<ChainVerification> {
  const entries = await listInvestigationEntries(db, scope, investigationId);
  for (const [index, entry] of entries.entries()) {
    const previous = index > 0 ? entries[index - 1] : undefined;
    const failure =
      (await checkStoredEntry(entry)) ?? (previous ? checkEntryLink(entry, previous) : null);
    if (failure) return { valid: false, checked: index + 1, broken_at_seq: index + 1 };
  }
  return { valid: true, checked: entries.length };
}
