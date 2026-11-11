import type { Db } from '../db/client';
import { listEntriesByKind } from '../db/repos/ledger';
import type { Scope } from '../db/scope';
import {
  createRootKeyRecord,
  createRotationRecord,
  type Signer,
  type SigningKeyRecord,
} from './keys';
import { publicKeyOf } from './signing';
import { appendEntry } from './writer';

export const SIGNING_KEY_TOOL = 'ledger.signing_key';

export class LedgerKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerKeyError';
  }
}

function parseRecord(json: string): SigningKeyRecord | null {
  try {
    const value = JSON.parse(json) as Partial<SigningKeyRecord>;
    if (typeof value.keyId !== 'string' || typeof value.publicKey !== 'string') return null;
    return value as SigningKeyRecord;
  } catch {
    return null;
  }
}

/** The key records a workspace has announced in its own chain, oldest first. */
export async function loadKeyRecords(db: Db, scope: Scope): Promise<SigningKeyRecord[]> {
  const rows = await listEntriesByKind(db, scope, 'config_change', SIGNING_KEY_TOOL);
  return rows.flatMap((row) => {
    const record = parseRecord(row.outputJson);
    return record ? [record] : [];
  });
}

/**
 * Makes sure the signer's key is announced in the workspace chain. The first key is a root
 * record. A new key needs the key it replaces, so a rotation is announced only when the
 * previous private key is supplied and is the one the chain currently trusts.
 */
export async function ensureKeyAnnounced(
  db: Db,
  scope: Scope,
  input: { signer: Signer; previousSigner?: Signer; now: number },
): Promise<SigningKeyRecord[]> {
  const records = await loadKeyRecords(db, scope);
  if (records.some((record) => record.keyId === input.signer.keyId)) return records;

  const publicKey = await publicKeyOf(input.signer.privateKey);
  let record: SigningKeyRecord;
  const latest = records[records.length - 1];
  if (!latest) {
    record = await createRootKeyRecord(publicKey, input.now);
  } else {
    if (!input.previousSigner || input.previousSigner.keyId !== latest.keyId) {
      throw new LedgerKeyError(
        `The signing key is not announced in this workspace and the current key ${latest.keyId} was not supplied to rotate from.`,
      );
    }
    record = await createRotationRecord({
      previous: input.previousSigner,
      publicKey,
      validFrom: input.now,
    });
  }
  await appendEntry(
    db,
    scope,
    { kind: 'config_change', tool: SIGNING_KEY_TOOL, output: record },
    { now: () => input.now },
  );
  return [...records, record];
}
