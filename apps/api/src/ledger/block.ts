import {
  ENCODING_VERSION,
  ZERO_HASH,
  canonicalJson,
  isSha256Hex,
  isSupportedEncodingVersion,
  sha256Hex,
} from './canonical';
import { keyValidAt, type Signer, type TrustedKey } from './keys';
import { merkleRoot } from './merkle';
import { SIGNING_ALGORITHM, signHash, verifyHashSignature } from './signing';

export const BLOCK_RECORD_TYPE = 'trails.ledger.block';

export interface BlockHeaderFields {
  encodingVersion: number;
  workspaceId: string;
  blockNo: number;
  prevBlockHash: string;
  firstWsSeq: number;
  lastWsSeq: number;
  merkleRoot: string;
  sealedAt: number;
}

export interface SealedBlock extends BlockHeaderFields {
  entryCount: number;
  hash: string;
  signature: string;
  signingKeyId: string;
  signingAlgorithm: string;
}

export type BlockFailure =
  | 'malformed_block'
  | 'entry_count_mismatch'
  | 'block_hash_mismatch'
  | 'unknown_signing_key'
  | 'signing_key_not_valid_at_seal'
  | 'unsupported_algorithm'
  | 'signature_invalid';

export class LedgerBlockError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(`${field}: ${message}`);
    this.name = 'LedgerBlockError';
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export function assertBlockHeader(header: BlockHeaderFields): void {
  if (!isSupportedEncodingVersion(header.encodingVersion)) {
    throw new LedgerBlockError('encodingVersion', 'is not a supported encoding version');
  }
  if (typeof header.workspaceId !== 'string' || header.workspaceId.length === 0) {
    throw new LedgerBlockError('workspaceId', 'must be a non-empty string');
  }
  if (!isPositiveInteger(header.blockNo)) {
    throw new LedgerBlockError('blockNo', 'must be a positive integer');
  }
  if (!isSha256Hex(header.prevBlockHash)) {
    throw new LedgerBlockError('prevBlockHash', 'must be a SHA-256 hex digest');
  }
  if ((header.blockNo === 1) !== (header.prevBlockHash === ZERO_HASH)) {
    throw new LedgerBlockError('prevBlockHash', 'is the zero hash for the first block only');
  }
  if (!isPositiveInteger(header.firstWsSeq)) {
    throw new LedgerBlockError('firstWsSeq', 'must be a positive integer');
  }
  if (!isPositiveInteger(header.lastWsSeq) || header.lastWsSeq < header.firstWsSeq) {
    throw new LedgerBlockError('lastWsSeq', 'must not come before the first entry');
  }
  if (!isSha256Hex(header.merkleRoot)) {
    throw new LedgerBlockError('merkleRoot', 'must be a SHA-256 hex digest');
  }
  if (!Number.isSafeInteger(header.sealedAt) || header.sealedAt < 0) {
    throw new LedgerBlockError('sealedAt', 'must be epoch milliseconds');
  }
}

export function encodeBlock(header: BlockHeaderFields): string {
  assertBlockHeader(header);
  return canonicalJson({
    record: BLOCK_RECORD_TYPE,
    encoding_version: header.encodingVersion,
    workspace_id: header.workspaceId,
    block_no: header.blockNo,
    prev_block_hash: header.prevBlockHash,
    first_ws_seq: header.firstWsSeq,
    last_ws_seq: header.lastWsSeq,
    merkle_root: header.merkleRoot,
    sealed_at: header.sealedAt,
  });
}

export function computeBlockHash(header: BlockHeaderFields): Promise<string> {
  return sha256Hex(encodeBlock(header));
}

export async function sealBlock(input: {
  workspaceId: string;
  blockNo: number;
  prevBlockHash: string;
  firstWsSeq: number;
  entryHashes: readonly string[];
  sealedAt: number;
  signer: Signer;
}): Promise<SealedBlock> {
  if (input.entryHashes.length === 0) {
    throw new LedgerBlockError('entryHashes', 'an empty period seals no block');
  }
  const header: BlockHeaderFields = {
    encodingVersion: ENCODING_VERSION,
    workspaceId: input.workspaceId,
    blockNo: input.blockNo,
    prevBlockHash: input.prevBlockHash,
    firstWsSeq: input.firstWsSeq,
    lastWsSeq: input.firstWsSeq + input.entryHashes.length - 1,
    merkleRoot: await merkleRoot(input.entryHashes),
    sealedAt: input.sealedAt,
  };
  const hash = await computeBlockHash(header);
  return {
    ...header,
    entryCount: input.entryHashes.length,
    hash,
    signature: await signHash(input.signer.privateKey, hash),
    signingKeyId: input.signer.keyId,
    signingAlgorithm: SIGNING_ALGORITHM,
  };
}

export async function verifyBlock(
  block: SealedBlock,
  keys: ReadonlyMap<string, TrustedKey>,
): Promise<BlockFailure | null> {
  let hash: string;
  try {
    hash = await computeBlockHash(block);
  } catch {
    return 'malformed_block';
  }
  if (block.entryCount !== block.lastWsSeq - block.firstWsSeq + 1) return 'entry_count_mismatch';
  if (hash !== block.hash) return 'block_hash_mismatch';
  if (block.signingAlgorithm !== SIGNING_ALGORITHM) return 'unsupported_algorithm';
  const key = keys.get(block.signingKeyId);
  if (!key) return 'unknown_signing_key';
  if (!keyValidAt(key, block.sealedAt)) return 'signing_key_not_valid_at_seal';
  if (!(await verifyHashSignature(key.publicKey, block.hash, block.signature))) {
    return 'signature_invalid';
  }
  return null;
}

export function linksTo(block: SealedBlock, previous: SealedBlock): boolean {
  return (
    block.workspaceId === previous.workspaceId &&
    block.blockNo === previous.blockNo + 1 &&
    block.prevBlockHash === previous.hash &&
    block.firstWsSeq === previous.lastWsSeq + 1 &&
    block.sealedAt >= previous.sealedAt
  );
}
