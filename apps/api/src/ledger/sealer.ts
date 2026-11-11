import { ID_PREFIXES, type AnchorKind } from '@trails/shared';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import {
  getLastBlock,
  getWorkspaceHeadEntry,
  insertLedgerAnchor,
  insertLedgerBlock,
  listEntriesFrom,
} from '../db/repos/ledger';
import type { Scope } from '../db/scope';
import { sealBlock } from './block';
import { ensureKeyAnnounced } from './chainKeys';
import { ZERO_HASH } from './canonical';
import type { Signer } from './keys';

export const DEFAULT_SEAL_MAX_ENTRIES = 500;
export const DEFAULT_SEAL_MAX_AGE_MS = 5 * 60_000;
const MAX_BLOCKS_PER_RUN = 20;

export interface SealOptions {
  signer: Signer;
  /** Needed only when the signer's key is new to a workspace that already has one. */
  previousSigner?: Signer;
  now?: () => number;
  maxEntries?: number;
  maxAgeMs?: number;
  anchorKinds?: readonly AnchorKind[];
}

export type SealTrigger = 'entries' | 'age';

export interface SealResult {
  sealed: { blockId: string; blockNo: number; entryCount: number; trigger: SealTrigger }[];
  /** Entries that are still waiting for a trigger. */
  pending: number;
}

export class LedgerSealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerSealError';
  }
}

async function nextPeriod(db: Db, scope: Scope) {
  const last = await getLastBlock(db, scope);
  return {
    last,
    blockNo: last ? last.blockNo + 1 : 1,
    prevBlockHash: last ? last.hash : ZERO_HASH,
    firstWsSeq: last ? last.lastWsSeq + 1 : 1,
  };
}

/**
 * Seals the unsealed entries of one workspace into blocks. A block is sealed when the
 * unsealed run reaches `maxEntries`, or when its oldest entry is `maxAgeMs` old. With no
 * unsealed entries nothing is sealed, so an idle workspace never produces empty blocks.
 */
export async function sealWorkspace(
  db: Db,
  scope: Scope,
  options: SealOptions,
): Promise<SealResult> {
  const clock = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? DEFAULT_SEAL_MAX_ENTRIES;
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_SEAL_MAX_AGE_MS;
  const result: SealResult = { sealed: [], pending: 0 };

  for (let round = 0; round < MAX_BLOCKS_PER_RUN; round++) {
    const period = await nextPeriod(db, scope);
    const head = await getWorkspaceHeadEntry(db, scope);
    if (!head || head.wsSeq < period.firstWsSeq) {
      result.pending = 0;
      return result;
    }
    const waiting = head.wsSeq - period.firstWsSeq + 1;
    const first = (await listEntriesFrom(db, scope, period.firstWsSeq, 1))[0];
    const now = clock();
    const trigger: SealTrigger | null =
      waiting >= maxEntries ? 'entries' : first && now - first.createdAt >= maxAgeMs ? 'age' : null;
    if (trigger === null) {
      result.pending = waiting;
      return result;
    }

    // Announcing a key is itself an entry, so it joins the block that it signs.
    await ensureKeyAnnounced(db, scope, {
      signer: options.signer,
      previousSigner: options.previousSigner,
      now,
    });

    const entries = await listEntriesFrom(db, scope, period.firstWsSeq, maxEntries);
    entries.forEach((entry, index) => {
      if (entry.wsSeq !== period.firstWsSeq + index) {
        throw new LedgerSealError(
          `The workspace chain has a gap before entry ${period.firstWsSeq + index}.`,
        );
      }
    });
    const lastEntry = entries[entries.length - 1];
    const sealedAt = Math.max(now, lastEntry?.createdAt ?? 0, period.last?.sealedAt ?? 0);
    const block = await sealBlock({
      workspaceId: scope.workspaceId,
      blockNo: period.blockNo,
      prevBlockHash: period.prevBlockHash,
      firstWsSeq: period.firstWsSeq,
      entryHashes: entries.map((entry) => entry.hash),
      sealedAt,
      signer: options.signer,
    });
    const blockId = newId(ID_PREFIXES.ledgerBlock, sealedAt);
    try {
      await insertLedgerBlock(db, scope, {
        id: blockId,
        blockNo: block.blockNo,
        prevBlockHash: block.prevBlockHash,
        firstWsSeq: block.firstWsSeq,
        lastWsSeq: block.lastWsSeq,
        entryCount: block.entryCount,
        merkleRoot: block.merkleRoot,
        encodingVersion: block.encodingVersion,
        sealedAt: block.sealedAt,
        hash: block.hash,
        signature: block.signature,
        signingKeyId: block.signingKeyId,
        signingAlgorithm: block.signingAlgorithm,
      });
    } catch (error) {
      // Another sealer won this period. Its block stands; ours is dropped.
      if (isUniqueViolation(error)) continue;
      throw error;
    }
    for (const kind of options.anchorKinds ?? []) {
      await insertLedgerAnchor(db, scope, {
        id: newId(ID_PREFIXES.ledgerAnchor, sealedAt),
        blockId,
        kind,
        status: 'pending',
        attempt: 1,
        reference: null,
        headHash: block.hash,
        detail: null,
        createdAt: sealedAt,
      });
    }
    result.sealed.push({
      blockId,
      blockNo: block.blockNo,
      entryCount: block.entryCount,
      trigger,
    });
  }
  return result;
}
