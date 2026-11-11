import { ANCHOR_KINDS, type AnchorKind } from '@trails/shared';
import { createDb, type Db } from '../db/client';
import { scopeFor } from '../db/scope';
import { workspaces } from '../db/schema';
import type { AppEnv } from '../env';
import { signerFromPrivateKey } from './keys';
import { sendWebhookAnchors } from './anchors';
import { sealWorkspace, DEFAULT_SEAL_MAX_AGE_MS, DEFAULT_SEAL_MAX_ENTRIES } from './sealer';
import { importPrivateKey } from './signing';

export interface SealerDeps {
  db?: Db;
  now?: () => number;
  fetch?: typeof fetch;
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function anchorKindsFrom(value: string | undefined): AnchorKind[] {
  return (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part): part is AnchorKind => (ANCHOR_KINDS as readonly string[]).includes(part));
}

/**
 * Runs from the minute cron. Without a signing key the ledger stays unsealed (entries are
 * still hash-linked) and the log says so; it never signs with a made-up key.
 */
export async function runSealer(env: AppEnv, deps: SealerDeps = {}) {
  const totals = { workspaces: 0, blocks: 0, failed: 0, skipped: false };
  if (!env.LEDGER_SIGNING_KEY) {
    console.error(JSON.stringify({ level: 'warn', msg: 'ledger_signing_key_missing' }));
    return { ...totals, skipped: true };
  }
  const signer = await signerFromPrivateKey(await importPrivateKey(env.LEDGER_SIGNING_KEY));
  const previousSigner = env.LEDGER_SIGNING_KEY_PREVIOUS
    ? await signerFromPrivateKey(await importPrivateKey(env.LEDGER_SIGNING_KEY_PREVIOUS))
    : undefined;
  const db = deps.db ?? createDb(env.DB);
  const rows = await db.select({ id: workspaces.id }).from(workspaces);
  totals.workspaces = rows.length;
  for (const row of rows) {
    try {
      const result = await sealWorkspace(db, scopeFor(row.id), {
        signer,
        previousSigner,
        now: deps.now,
        maxEntries: positiveInt(env.LEDGER_SEAL_MAX_ENTRIES, DEFAULT_SEAL_MAX_ENTRIES),
        maxAgeMs:
          positiveInt(env.LEDGER_SEAL_MAX_AGE_SECONDS, DEFAULT_SEAL_MAX_AGE_MS / 1000) * 1000,
        anchorKinds: anchorKindsFrom(env.LEDGER_ANCHOR_KINDS),
      });
      totals.blocks += result.sealed.length;
      await sendWebhookAnchors({
        db,
        scope: scopeFor(row.id),
        masterKey: env.SECRETS_MASTER_KEY,
        fetch: deps.fetch,
        now: deps.now,
      });
    } catch {
      totals.failed += 1;
      console.error(JSON.stringify({ level: 'error', msg: 'seal_failed', workspace_id: row.id }));
    }
  }
  return totals;
}
