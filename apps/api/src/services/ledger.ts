import type { LedgerKind } from '@trails/shared';
import type { Db } from '../db/client';
import { getCaseById } from '../db/repos/cases';
import {
  getLastBlock,
  getWorkspaceHeadEntry,
  listBlocks,
  listEntryPage,
  listRecentAnchors,
  type LedgerBlockRow,
  type LedgerEntryRow,
} from '../db/repos/ledger';
import type { Scope } from '../db/scope';
import { HttpError } from '../errors';
import { toBlockRecord, toEntryRecord } from '../ledger/bundle';
import { buildCaseProof, ProofError } from '../ledger/proof';
import { verifyRange } from '../ledger/range';

const lastVerifyKey = (scope: Scope) => `ledger:last_verify:${scope.workspaceId}`;

interface LastVerify {
  at: number;
  ok: boolean;
}

async function readLastVerify(
  kv: KVNamespace | undefined,
  scope: Scope,
): Promise<LastVerify | null> {
  if (!kv) return null;
  try {
    const value = await kv.get<LastVerify>(lastVerifyKey(scope), 'json');
    return value && typeof value.at === 'number' ? value : null;
  } catch {
    return null;
  }
}

export async function recordVerification(
  kv: KVNamespace | undefined,
  scope: Scope,
  result: LastVerify,
) {
  if (!kv) return;
  try {
    await kv.put(lastVerifyKey(scope), JSON.stringify(result));
  } catch {
    console.error(JSON.stringify({ level: 'error', msg: 'last_verify_not_saved' }));
  }
}

function blockView(row: LedgerBlockRow) {
  return toBlockRecord(row as never);
}

function anchorView(row: Awaited<ReturnType<typeof listRecentAnchors>>[number]) {
  return {
    id: row.id,
    block_id: row.blockId,
    kind: row.kind,
    status: row.status,
    attempt: row.attempt,
    reference: row.reference,
    head_hash: row.headHash,
    detail: row.detail,
    created_at: row.createdAt,
  };
}

function entryView(row: LedgerEntryRow) {
  return toEntryRecord(row as never);
}

export async function verifyLedger(
  deps: { db: Db; scope: Scope; kv?: KVNamespace; now?: () => number },
  query: { from_ws_seq?: number; to_ws_seq?: number; case_id?: string },
) {
  const result = await verifyRange(deps.db, deps.scope, {
    fromWsSeq: query.from_ws_seq,
    toWsSeq: query.to_ws_seq,
    caseId: query.case_id,
  });
  const verifiedAt = (deps.now ?? Date.now)();
  // A partial check does not stand in for a full one, so only whole-ledger runs are remembered.
  if (query.from_ws_seq === undefined && query.to_ws_seq === undefined && !query.case_id) {
    await recordVerification(deps.kv, deps.scope, { at: verifiedAt, ok: result.ok });
  }
  const broken = result.firstBreak;
  return {
    ok: result.ok,
    verified_at: verifiedAt,
    from_ws_seq: result.fromWsSeq,
    to_ws_seq: result.toWsSeq,
    entries_checked: result.entriesChecked,
    blocks_checked: result.blocksChecked,
    anchors_checked: result.anchorsChecked,
    first_break: broken
      ? {
          ws_seq: broken.wsSeq,
          case_id: broken.caseId,
          entry_id: broken.entryId,
          reason: broken.reason,
          detail: broken.detail,
        }
      : null,
  };
}

export async function getLedgerStatus(deps: { db: Db; scope: Scope; kv?: KVNamespace }) {
  const [head, lastBlock, anchors, last] = await Promise.all([
    getWorkspaceHeadEntry(deps.db, deps.scope),
    getLastBlock(deps.db, deps.scope),
    listRecentAnchors(deps.db, deps.scope, 50),
    readLastVerify(deps.kv, deps.scope),
  ]);
  const seen = new Set<string>();
  const lastByKind = anchors.filter((anchor) => {
    if (seen.has(anchor.kind)) return false;
    seen.add(anchor.kind);
    return true;
  });
  const headSeq = head?.wsSeq ?? 0;
  return {
    last_verified_at: last?.at ?? null,
    last_verification_ok: last?.ok ?? null,
    last_block: lastBlock ? blockView(lastBlock) : null,
    last_anchor_by_kind: lastByKind.map(anchorView),
    unsealed_entries: Math.max(0, headSeq - (lastBlock?.lastWsSeq ?? 0)),
    head_hash: head?.hash ?? null,
    head_ws_seq: headSeq,
  };
}

export async function listLedgerEntries(
  deps: { db: Db; scope: Scope },
  query: { case_id?: string; kind?: LedgerKind; page: number; page_size: number },
) {
  const { items, total } = await listEntryPage(
    deps.db,
    deps.scope,
    { caseId: query.case_id, kind: query.kind },
    query.page,
    query.page_size,
  );
  return { items: items.map(entryView), total, page: query.page, pageSize: query.page_size };
}

export async function listLedgerBlocks(deps: { db: Db; scope: Scope }) {
  const rows = await listBlocks(deps.db, deps.scope);
  return { items: rows.reverse().map(blockView) };
}

export async function getCaseProof(
  deps: { db: Db; scope: Scope; now?: () => number },
  caseId: string,
) {
  const found = await getCaseById(deps.db, deps.scope, caseId);
  if (!found) throw new HttpError(404, 'not_found', `Case ${caseId} was not found`);
  try {
    return await buildCaseProof(deps.db, deps.scope, caseId, (deps.now ?? Date.now)());
  } catch (error) {
    if (error instanceof ProofError) {
      throw new HttpError(409, 'ledger_incomplete', error.message);
    }
    throw error;
  }
}
