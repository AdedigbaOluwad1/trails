import type { LedgerEntryRow } from '../db/repos/ledger';
import { canonicalJson, hashValue } from './canonical';
import { computeEntryHash, type LedgerEntryFields } from './entry';
import { isTruncatedValue } from './storage';

export type EntryBreakReason =
  | 'entry_hash_mismatch'
  | 'case_chain_broken'
  | 'workspace_chain_broken'
  | 'timestamp_backwards'
  | 'missing_entry';

export interface EntryBreak {
  reason: EntryBreakReason;
  detail: string;
}

export function rowToFields(row: LedgerEntryRow): LedgerEntryFields {
  return {
    encodingVersion: row.encodingVersion,
    workspaceId: row.workspaceId,
    caseId: row.caseId,
    investigationId: row.investigationId,
    seq: row.seq,
    wsSeq: row.wsSeq,
    createdAt: row.createdAt,
    kind: row.kind,
    tool: row.tool,
    toolVersionId: row.toolVersionId,
    inputHash: row.inputHash,
    outputHash: row.outputHash,
    payloadHash: row.payloadHash,
    prevHash: row.prevHash,
    wsPrevHash: row.wsPrevHash,
  };
}

async function storedValueMatches(json: string, hash: string): Promise<boolean> {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return false;
  }
  if (canonicalJson(value) !== json) return false;
  if (isTruncatedValue(value)) return true;
  return (await hashValue(value)) === hash;
}

export async function checkStoredEntry(row: LedgerEntryRow): Promise<EntryBreak | null> {
  let hash: string;
  try {
    hash = await computeEntryHash(rowToFields(row));
  } catch {
    return { reason: 'entry_hash_mismatch', detail: 'The entry is malformed.' };
  }
  if (hash !== row.hash) {
    return { reason: 'entry_hash_mismatch', detail: 'The stored hash does not match the entry.' };
  }
  if (!(await storedValueMatches(row.inputJson, row.inputHash))) {
    return { reason: 'entry_hash_mismatch', detail: 'The stored input does not match its hash.' };
  }
  if (!(await storedValueMatches(row.outputJson, row.outputHash))) {
    return { reason: 'entry_hash_mismatch', detail: 'The stored output does not match its hash.' };
  }
  return null;
}

export function checkEntryLink(row: LedgerEntryRow, previous: LedgerEntryRow): EntryBreak | null {
  if (row.wsSeq <= previous.wsSeq) {
    return {
      reason: 'workspace_chain_broken',
      detail: 'The workspace sequence does not increase.',
    };
  }
  if (row.createdAt < previous.createdAt) {
    return {
      reason: 'timestamp_backwards',
      detail: 'The entry is dated before the one before it.',
    };
  }
  if (row.wsSeq === previous.wsSeq + 1 && row.wsPrevHash !== previous.hash) {
    return {
      reason: 'workspace_chain_broken',
      detail: 'ws_prev_hash does not match the entry before it in the workspace.',
    };
  }
  const sameCase = row.caseId !== null && row.caseId === previous.caseId;
  if (sameCase && row.seq !== null && previous.seq !== null) {
    if (row.seq !== previous.seq + 1) {
      return {
        reason: 'missing_entry',
        detail: `Entry ${previous.seq + 1} of the case is missing.`,
      };
    }
    if (row.prevHash !== previous.hash) {
      return {
        reason: 'case_chain_broken',
        detail: 'prev_hash does not match the entry before it in the case.',
      };
    }
  }
  return null;
}
