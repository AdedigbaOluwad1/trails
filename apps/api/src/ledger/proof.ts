import type { Db } from '../db/client';
import { listAnchorsForBlocks, listBlocks, listCaseEntries } from '../db/repos/ledger';
import type { Scope } from '../db/scope';
import {
  buildProofBundle,
  type AnchorRecord,
  type ProofBundle,
  type StoredBlock,
  type StoredEntry,
} from './bundle';
import { entriesOfBlock, loadKeyChain } from './range';
import type { SigningKeyRecord, TrustedKey } from './keys';

export class ProofError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProofError';
  }
}

/** The key records in order, with the end of each key's life taken from the next one. */
function asTrustedKeys(records: readonly SigningKeyRecord[]): TrustedKey[] {
  const ordered = [...records].sort((a, b) => a.validFrom - b.validFrom);
  return ordered.map((record, index) => ({
    ...record,
    validTo: ordered[index + 1]?.validFrom ?? null,
  }));
}

/**
 * The proof bundle for one case: its entries, an inclusion proof for each sealed one, the blocks
 * and anchors involved, and the keys. It holds hashes and metadata only, no input or output
 * values and no secrets. If the stored keys do not chain, they are still handed over so that the
 * offline verifier can report why; the server does not vouch for them.
 */
export async function buildCaseProof(
  db: Db,
  scope: Scope,
  caseId: string,
  now: number,
): Promise<ProofBundle> {
  const entries = await listCaseEntries(db, scope, caseId);
  const blocks = await listBlocks(db, scope);
  const wanted = blocks.filter((block) =>
    entries.some((entry) => entry.wsSeq >= block.firstWsSeq && entry.wsSeq <= block.lastWsSeq),
  );

  const withHashes: { block: StoredBlock; entryHashes: string[] }[] = [];
  for (const block of wanted) {
    const covered = await entriesOfBlock(db, scope, block);
    if (!covered) {
      throw new ProofError(`Block ${block.blockNo} covers an entry that is missing.`);
    }
    withHashes.push({ block, entryHashes: covered.map((entry) => entry.hash) });
  }

  const { records, chain } = await loadKeyChain(db, scope);
  const keys = chain?.ok ? [...chain.keys.values()] : asTrustedKeys(records);

  const anchorRows = await listAnchorsForBlocks(
    db,
    scope,
    wanted.map((block) => block.id),
  );
  const anchors: AnchorRecord[] = anchorRows.map((row) => ({
    id: row.id,
    block_id: row.blockId,
    kind: row.kind,
    status: row.status,
    attempt: row.attempt,
    reference: row.reference,
    head_hash: row.headHash,
    detail: row.detail,
    created_at: row.createdAt,
  }));

  return buildProofBundle({
    workspaceId: scope.workspaceId,
    caseId,
    generatedAt: now,
    caseEntries: entries as StoredEntry[],
    blocks: withHashes,
    keys,
    anchors,
  });
}
