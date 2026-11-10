import {
  canonicalJson,
  isSupportedEncodingVersion,
  sha256Hex,
  ENCODING_VERSION,
} from './canonical';
import { hexToBytes } from './bytes';
import {
  SIGNING_ALGORITHM,
  isPublicKeyHex,
  publicKeyOf,
  signHash,
  verifyHashSignature,
} from './signing';

export const KEY_RECORD_TYPE = 'trails.ledger.signing_key';
const KEY_ID_PREFIX = 'key_';
const KEY_ID_HEX_CHARS = 32;

export interface SigningKeyRecord {
  keyId: string;
  algorithm: string;
  publicKey: string;
  validFrom: number;
  previousKeyId: string | null;
  rotationSignature: string | null;
  encodingVersion: number;
}

export interface TrustedKey extends SigningKeyRecord {
  validTo: number | null;
}

export interface Signer {
  keyId: string;
  privateKey: CryptoKey;
}

export type KeyChainFailure =
  | 'no_keys'
  | 'duplicate_key'
  | 'malformed_key'
  | 'key_id_mismatch'
  | 'unsupported_algorithm'
  | 'no_root_key'
  | 'multiple_root_keys'
  | 'untrusted_root_key'
  | 'unknown_previous_key'
  | 'forked_rotation'
  | 'rotation_signature_invalid'
  | 'rotation_goes_backwards';

export type KeyChainResult =
  | { ok: true; rootKeyId: string; keys: Map<string, TrustedKey> }
  | { ok: false; reason: KeyChainFailure; keyId: string | null };

export async function computeKeyId(publicKey: string): Promise<string> {
  if (!isPublicKeyHex(publicKey)) throw new TypeError('Expected a 32-byte public key in hex.');
  const digest = await sha256Hex(hexToBytes(publicKey));
  return `${KEY_ID_PREFIX}${digest.slice(0, KEY_ID_HEX_CHARS)}`;
}

export function encodeKeyRecord(record: SigningKeyRecord): string {
  return canonicalJson({
    record: KEY_RECORD_TYPE,
    encoding_version: record.encodingVersion,
    key_id: record.keyId,
    algorithm: record.algorithm,
    public_key: record.publicKey,
    valid_from: record.validFrom,
    previous_key_id: record.previousKeyId,
  });
}

export function computeKeyRecordHash(record: SigningKeyRecord): Promise<string> {
  return sha256Hex(encodeKeyRecord(record));
}

export async function createRootKeyRecord(
  publicKey: string,
  validFrom: number,
): Promise<SigningKeyRecord> {
  return {
    keyId: await computeKeyId(publicKey),
    algorithm: SIGNING_ALGORITHM,
    publicKey,
    validFrom,
    previousKeyId: null,
    rotationSignature: null,
    encodingVersion: ENCODING_VERSION,
  };
}

export async function createRotationRecord(input: {
  previous: Signer;
  publicKey: string;
  validFrom: number;
}): Promise<SigningKeyRecord> {
  const unsigned: SigningKeyRecord = {
    keyId: await computeKeyId(input.publicKey),
    algorithm: SIGNING_ALGORITHM,
    publicKey: input.publicKey,
    validFrom: input.validFrom,
    previousKeyId: input.previous.keyId,
    rotationSignature: null,
    encodingVersion: ENCODING_VERSION,
  };
  const signature = await signHash(input.previous.privateKey, await computeKeyRecordHash(unsigned));
  return { ...unsigned, rotationSignature: signature };
}

export async function signerFromPrivateKey(privateKey: CryptoKey): Promise<Signer> {
  return { keyId: await computeKeyId(await publicKeyOf(privateKey)), privateKey };
}

function isWellFormed(record: SigningKeyRecord): boolean {
  return (
    typeof record.keyId === 'string' &&
    isPublicKeyHex(record.publicKey) &&
    isSupportedEncodingVersion(record.encodingVersion) &&
    Number.isSafeInteger(record.validFrom) &&
    record.validFrom >= 0 &&
    (record.previousKeyId === null || typeof record.previousKeyId === 'string') &&
    (record.previousKeyId === null) === (record.rotationSignature === null)
  );
}

export async function verifyKeyChain(
  records: readonly SigningKeyRecord[],
  options: { trustedRootKeyId?: string } = {},
): Promise<KeyChainResult> {
  const fail = (reason: KeyChainFailure, keyId: string | null): KeyChainResult => ({
    ok: false,
    reason,
    keyId,
  });
  if (records.length === 0) return fail('no_keys', null);

  const byId = new Map<string, SigningKeyRecord>();
  for (const record of records) {
    if (!isWellFormed(record)) return fail('malformed_key', record.keyId ?? null);
    if (record.algorithm !== SIGNING_ALGORITHM) return fail('unsupported_algorithm', record.keyId);
    if (record.keyId !== (await computeKeyId(record.publicKey))) {
      return fail('key_id_mismatch', record.keyId);
    }
    if (byId.has(record.keyId)) return fail('duplicate_key', record.keyId);
    byId.set(record.keyId, record);
  }

  const roots = records.filter((record) => record.previousKeyId === null);
  const root = roots[0];
  if (!root) return fail('no_root_key', null);
  if (roots.length > 1) return fail('multiple_root_keys', (roots[1] as SigningKeyRecord).keyId);
  if (options.trustedRootKeyId !== undefined && options.trustedRootKeyId !== root.keyId) {
    return fail('untrusted_root_key', root.keyId);
  }

  const successor = new Map<string, SigningKeyRecord>();
  for (const record of records) {
    if (record.previousKeyId === null) continue;
    if (!byId.has(record.previousKeyId)) return fail('unknown_previous_key', record.keyId);
    if (successor.has(record.previousKeyId)) return fail('forked_rotation', record.keyId);
    successor.set(record.previousKeyId, record);
  }

  const keys = new Map<string, TrustedKey>();
  let current: SigningKeyRecord = root;
  for (;;) {
    const next = successor.get(current.keyId);
    keys.set(current.keyId, { ...current, validTo: next ? next.validFrom : null });
    if (!next) break;
    if (next.validFrom < current.validFrom) return fail('rotation_goes_backwards', next.keyId);
    const signed = await verifyHashSignature(
      current.publicKey,
      await computeKeyRecordHash(next),
      next.rotationSignature ?? '',
    );
    if (!signed) return fail('rotation_signature_invalid', next.keyId);
    current = next;
  }
  if (keys.size !== records.length) {
    const orphan = records.find((record) => !keys.has(record.keyId));
    return fail('unknown_previous_key', orphan?.keyId ?? null);
  }
  return { ok: true, rootKeyId: root.keyId, keys };
}

export function keyValidAt(key: TrustedKey, at: number): boolean {
  return at >= key.validFrom && (key.validTo === null || at < key.validTo);
}
