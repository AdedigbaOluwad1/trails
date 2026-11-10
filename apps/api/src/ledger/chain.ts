import type { LedgerKind } from '@trails/shared';
import { ENCODING_VERSION, ZERO_HASH, hashValue } from './canonical';
import { computeEntryHash, type LedgerEntryFields } from './entry';

export interface HashedEntry extends LedgerEntryFields {
  hash: string;
}

export interface CaseHead {
  seq: number;
  hash: string;
  createdAt: number;
}

export interface WorkspaceHead {
  wsSeq: number;
  hash: string;
  createdAt: number;
}

export interface EntryFacts {
  caseId: string | null;
  investigationId?: string | null;
  kind: LedgerKind;
  tool?: string | null;
  toolVersionId?: string | null;
  input?: unknown;
  output?: unknown;
  payload?: unknown;
}

export class LedgerOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerOrderError';
  }
}

export async function chainEntry(input: {
  workspaceId: string;
  facts: EntryFacts;
  caseHead: CaseHead | null;
  workspaceHead: WorkspaceHead | null;
  now: number;
}): Promise<HashedEntry> {
  const { facts, caseHead, workspaceHead, now } = input;
  if (facts.caseId === null && caseHead !== null) {
    throw new LedgerOrderError('A workspace-only entry has no case chain.');
  }
  const latest = Math.max(workspaceHead?.createdAt ?? 0, caseHead?.createdAt ?? 0);
  if (now < latest) {
    throw new LedgerOrderError(`Timestamp ${now} is earlier than the previous entry at ${latest}.`);
  }
  const fields: LedgerEntryFields = {
    encodingVersion: ENCODING_VERSION,
    workspaceId: input.workspaceId,
    caseId: facts.caseId,
    investigationId: facts.investigationId ?? null,
    seq: facts.caseId === null ? null : (caseHead?.seq ?? 0) + 1,
    wsSeq: (workspaceHead?.wsSeq ?? 0) + 1,
    createdAt: now,
    kind: facts.kind,
    tool: facts.tool ?? null,
    toolVersionId: facts.toolVersionId ?? null,
    inputHash: await hashValue(facts.input ?? {}),
    outputHash: await hashValue(facts.output ?? {}),
    payloadHash: await hashValue(facts.payload ?? {}),
    prevHash: caseHead?.hash ?? ZERO_HASH,
    wsPrevHash: workspaceHead?.hash ?? ZERO_HASH,
  };
  return { ...fields, hash: await computeEntryHash(fields) };
}
