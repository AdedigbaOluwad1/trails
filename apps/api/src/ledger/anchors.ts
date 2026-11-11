import { ID_PREFIXES } from '@trails/shared';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import {
  insertLedgerAnchor,
  listBlocks,
  listRecentAnchors,
  type LedgerAnchorRow,
} from '../db/repos/ledger';
import { emitEvent, type EventDeps } from '../services/webhookEvents';
import { appendEntry } from './writer';

export const MAX_ANCHOR_ATTEMPTS = 3;

export async function sendWebhookAnchors(deps: EventDeps) {
  const { db, scope } = deps;
  const now = deps.now ?? Date.now;
  const anchors = await listRecentAnchors(db, scope, 500);
  const latest = new Map<string, LedgerAnchorRow>();
  for (const anchor of anchors) {
    if (anchor.kind !== 'webhook') continue;
    const current = latest.get(anchor.blockId);
    if (!current || anchor.attempt > current.attempt) latest.set(anchor.blockId, anchor);
  }
  const blocks = new Map((await listBlocks(db, scope)).map((block) => [block.id, block]));
  let sent = 0;
  for (const anchor of latest.values()) {
    const block = blocks.get(anchor.blockId);
    const open = anchor.status === 'pending' || anchor.status === 'failed';
    if (!block || !open || anchor.attempt > MAX_ANCHOR_ATTEMPTS) continue;
    const result = await emitEvent(deps, {
      type: 'ledger.sealed',
      data: {
        block_id: block.id,
        block_no: block.blockNo,
        head_hash: block.hash,
        merkle_root: block.merkleRoot,
        entry_count: block.entryCount,
        sealed_at: block.sealedAt,
      },
    });
    const ok = result.delivered > 0;
    await insertLedgerAnchor(db, scope, {
      id: newId(ID_PREFIXES.ledgerAnchor, now()),
      blockId: block.id,
      kind: 'webhook',
      status: ok ? 'confirmed' : 'failed',
      attempt: anchor.attempt + 1,
      reference: ok ? (result.eventIds[0] ?? null) : null,
      headHash: block.hash,
      detail: ok ? null : result.attempted === 0 ? 'no_endpoint' : 'delivery_failed',
      createdAt: now(),
    });
    await appendEntry(
      db,
      scope,
      {
        kind: 'anchor_attempt',
        payload: {
          block_id: block.id,
          block_no: block.blockNo,
          kind: 'webhook',
          status: ok ? 'confirmed' : 'failed',
          head_hash: block.hash,
        },
      },
      { now: deps.now },
    );
    sent += ok ? 1 : 0;
  }
  return { sent };
}

export type AnchorSource = (block: { id: string; blockNo: number }) => Promise<string | null>;

export interface AnchorMismatch {
  blockNo: number;
  blockId: string;
  expected: string | null;
  actual: string;
}

export async function compareWithAnchors(db: Db, scope: Scope, received: AnchorSource) {
  const blocks = await listBlocks(db, scope);
  const anchors = await listRecentAnchors(db, scope, 1000);
  const confirmed = new Set(
    anchors.filter((a) => a.kind === 'webhook' && a.status === 'confirmed').map((a) => a.blockId),
  );
  const mismatches: AnchorMismatch[] = [];
  let checked = 0;
  for (const block of blocks) {
    if (!confirmed.has(block.id)) continue;
    checked += 1;
    const expected = await received({ id: block.id, blockNo: block.blockNo });
    if (expected !== block.hash) {
      mismatches.push({ blockNo: block.blockNo, blockId: block.id, expected, actual: block.hash });
    }
  }
  return { ok: mismatches.length === 0, checked, mismatches };
}
