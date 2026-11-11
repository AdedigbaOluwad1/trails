import type { Db } from '../db/client';
import {
  listAnchorsForBlocks,
  listBlocks,
  listCaseEntries,
  listEntriesFrom,
  type LedgerBlockRow,
  type LedgerEntryRow,
} from '../db/repos/ledger';
import type { Scope } from '../db/scope';
import { verifyBlock, linksTo, type BlockFailure } from './block';
import { ZERO_HASH } from './canonical';
import { loadKeyRecords } from './chainKeys';
import {
  verifyKeyChain,
  type KeyChainResult,
  type SigningKeyRecord,
  type TrustedKey,
} from './keys';
import { merkleRoot } from './merkle';
import { checkEntryLink, checkStoredEntry } from './verify';

export const MAX_VERIFY_ENTRIES = 10_000;
const CHUNK = 1000;

/** The reasons the API contract can name. Finer detail goes in `detail`. */
export type RangeBreakReason =
  | 'entry_hash_mismatch'
  | 'case_chain_broken'
  | 'workspace_chain_broken'
  | 'timestamp_backwards'
  | 'missing_entry'
  | 'merkle_root_mismatch'
  | 'block_link_broken'
  | 'signature_invalid'
  | 'anchor_mismatch';

export interface RangeBreak {
  wsSeq: number;
  caseId: string | null;
  entryId: string | null;
  reason: RangeBreakReason;
  detail: string;
}

export interface RangeResult {
  ok: boolean;
  fromWsSeq: number | null;
  toWsSeq: number | null;
  entriesChecked: number;
  blocksChecked: number;
  anchorsChecked: number;
  firstBreak: RangeBreak | null;
}

const BLOCK_REASON: Record<BlockFailure, RangeBreakReason> = {
  malformed_block: 'block_link_broken',
  entry_count_mismatch: 'block_link_broken',
  block_hash_mismatch: 'signature_invalid',
  unknown_signing_key: 'signature_invalid',
  signing_key_not_valid_at_seal: 'signature_invalid',
  unsupported_algorithm: 'signature_invalid',
  signature_invalid: 'signature_invalid',
};

/** The keys a workspace has announced, checked as a chain. Records are never trusted blindly. */
export async function loadKeyChain(
  db: Db,
  scope: Scope,
): Promise<{ records: SigningKeyRecord[]; chain: KeyChainResult | null }> {
  const records = await loadKeyRecords(db, scope);
  return { records, chain: records.length === 0 ? null : await verifyKeyChain(records) };
}

/** The entries of one block, in order, or null if any of them is missing. */
export async function entriesOfBlock(
  db: Db,
  scope: Scope,
  block: Pick<LedgerBlockRow, 'firstWsSeq' | 'entryCount'>,
): Promise<LedgerEntryRow[] | null> {
  const entries = await listEntriesFrom(db, scope, block.firstWsSeq, block.entryCount);
  const whole =
    entries.length === block.entryCount &&
    entries.every((entry, index) => entry.wsSeq === block.firstWsSeq + index);
  return whole ? entries : null;
}

async function scanEntries(
  db: Db,
  scope: Scope,
  options: { from: number; to: number; caseId?: string },
  breaks: RangeBreak[],
): Promise<{ checked: number; first: number | null; last: number | null }> {
  const add = (row: LedgerEntryRow, reason: RangeBreakReason, detail: string) =>
    breaks.push({ wsSeq: row.wsSeq, caseId: row.caseId, entryId: row.id, reason, detail });

  let entries: LedgerEntryRow[];
  if (options.caseId) {
    entries = (await listCaseEntries(db, scope, options.caseId)).filter(
      (row) => row.wsSeq >= options.from && row.wsSeq <= options.to,
    );
  } else {
    entries = [];
    // Start one entry early so the first entry of the range can be linked to its parent.
    let cursor = Math.max(1, options.from - 1);
    while (entries.length < MAX_VERIFY_ENTRIES + 1) {
      const page = await listEntriesFrom(db, scope, cursor, CHUNK);
      entries.push(...page);
      const last = page[page.length - 1];
      if (page.length < CHUNK || !last || last.wsSeq >= options.to) break;
      cursor = last.wsSeq + 1;
    }
    entries = entries.filter((row) => row.wsSeq <= options.to);
  }

  const startsAtOrigin = options.caseId !== undefined || options.from <= 1;
  const lastByCase = new Map<string, LedgerEntryRow>();
  let previous: LedgerEntryRow | null = null;
  let checked = 0;
  let first: number | null = null;
  let last: number | null = null;
  let count = 0;

  for (const row of entries) {
    const inRange = row.wsSeq >= options.from;
    if (inRange) {
      if (++count > MAX_VERIFY_ENTRIES) break;
      const broken = await checkStoredEntry(row);
      if (broken) add(row, broken.reason, broken.detail);
      checked++;
      first ??= row.wsSeq;
      last = row.wsSeq;
    }
    if (!options.caseId && previous && inRange) {
      if (row.wsSeq !== previous.wsSeq + 1 && row.wsSeq > previous.wsSeq) {
        add(row, 'missing_entry', `Entry ${previous.wsSeq + 1} of the workspace is missing.`);
      } else {
        const link = checkEntryLink(row, previous);
        if (link) add(row, link.reason, link.detail);
      }
    }
    if (row.caseId !== null && inRange) {
      const before = lastByCase.get(row.caseId);
      if (before) {
        if (row.seq !== null && before.seq !== null && row.seq !== before.seq + 1) {
          add(row, 'missing_entry', `Entry ${before.seq + 1} of the case is missing.`);
        } else if (row.prevHash !== before.hash) {
          add(
            row,
            'case_chain_broken',
            'prev_hash does not match the entry before it in the case.',
          );
        }
      } else if (startsAtOrigin) {
        if (row.seq !== 1) {
          add(row, 'missing_entry', 'The case does not start at its first entry.');
        } else if (row.prevHash !== ZERO_HASH) {
          add(
            row,
            'case_chain_broken',
            'The first entry of the case does not start from the zero hash.',
          );
        }
      }
    }
    if (row.caseId !== null) lastByCase.set(row.caseId, row);
    previous = row;
  }
  return { checked, first, last };
}

/**
 * Checks both chains, every block touching the range, the keys, and the stored anchors.
 * It is bounded: at most MAX_VERIFY_ENTRIES entries per call, and `toWsSeq` says how far it got.
 */
export async function verifyRange(
  db: Db,
  scope: Scope,
  options: { fromWsSeq?: number; toWsSeq?: number; caseId?: string } = {},
): Promise<RangeResult> {
  const breaks: RangeBreak[] = [];
  const from = options.fromWsSeq ?? 1;
  const to = options.toWsSeq ?? Number.MAX_SAFE_INTEGER;

  const scanned = await scanEntries(db, scope, { from, to, caseId: options.caseId }, breaks);
  const keyState = await loadKeyChain(db, scope);
  const allBlocks = await listBlocks(db, scope);

  const lo = scanned.first;
  const hi = scanned.last;
  const touching =
    lo === null || hi === null
      ? []
      : allBlocks.filter((block) => block.lastWsSeq >= lo && block.firstWsSeq <= hi);

  const keyProblem = keyState.chain && !keyState.chain.ok ? keyState.chain : null;
  if (keyProblem && touching.length > 0) {
    breaks.push({
      wsSeq: touching[0]!.firstWsSeq,
      caseId: null,
      entryId: null,
      reason: 'signature_invalid',
      detail: `The signing key chain is not valid (${keyProblem.reason}).`,
    });
  }

  for (const block of touching) {
    const at = (reason: RangeBreakReason, detail: string) =>
      breaks.push({ wsSeq: block.firstWsSeq, caseId: null, entryId: null, reason, detail });
    if (keyState.chain?.ok) {
      const failure = await verifyBlock(block, keyState.chain.keys);
      if (failure) at(BLOCK_REASON[failure], `Block ${block.blockNo}: ${failure}.`);
    } else if (!keyProblem) {
      at('signature_invalid', `Block ${block.blockNo} is signed but no key has been announced.`);
    }
    const before = allBlocks.find((candidate) => candidate.blockNo === block.blockNo - 1);
    if (block.blockNo === 1) {
      if (block.firstWsSeq !== 1)
        at('block_link_broken', 'The first block does not start at entry 1.');
    } else if (!before) {
      at('block_link_broken', `Block ${block.blockNo - 1} is missing.`);
    } else if (!linksTo(block, before)) {
      at('block_link_broken', `Block ${block.blockNo} does not link to block ${before.blockNo}.`);
    }
    const covered = await entriesOfBlock(db, scope, block);
    if (!covered) {
      at('missing_entry', `Block ${block.blockNo} covers an entry that is missing.`);
    } else if ((await merkleRoot(covered.map((entry) => entry.hash))) !== block.merkleRoot) {
      at('merkle_root_mismatch', `Block ${block.blockNo} does not match the entries it covers.`);
    }
  }

  const anchors = await listAnchorsForBlocks(
    db,
    scope,
    touching.map((block) => block.id),
  );
  for (const anchor of anchors) {
    const block = touching.find((candidate) => candidate.id === anchor.blockId);
    if (block && anchor.headHash !== block.hash) {
      breaks.push({
        wsSeq: block.firstWsSeq,
        caseId: null,
        entryId: null,
        reason: 'anchor_mismatch',
        detail: `Anchor ${anchor.id} was recorded for a different block hash.`,
      });
    }
  }

  breaks.sort((a, b) => a.wsSeq - b.wsSeq);
  return {
    ok: breaks.length === 0,
    fromWsSeq: scanned.first,
    toWsSeq: scanned.last,
    entriesChecked: scanned.checked,
    blocksChecked: touching.length,
    anchorsChecked: anchors.length,
    firstBreak: breaks[0] ?? null,
  };
}

export type { TrustedKey };
