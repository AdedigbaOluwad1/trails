import type { AnchorKind, AnchorStatus, LedgerKind } from '@trails/shared';
import type { SealedBlock } from './block';
import type { HashedEntry } from './chain';
import type { TrustedKey } from './keys';
import { inclusionProof, type InclusionStep } from './merkle';

export const PROOF_BUNDLE_VERSION = 1;

export interface EntryRecord {
  id: string;
  workspace_id: string;
  case_id: string | null;
  investigation_id: string | null;
  seq: number | null;
  ws_seq: number;
  kind: LedgerKind;
  tool: string | null;
  tool_version_id: string | null;
  created_at: number;
  input_hash: string;
  output_hash: string;
  payload_hash: string;
  prev_hash: string;
  ws_prev_hash: string;
  hash: string;
  encoding_version: number;
}

export interface BlockRecord {
  id: string;
  workspace_id: string;
  block_no: number;
  prev_block_hash: string;
  first_ws_seq: number;
  last_ws_seq: number;
  entry_count: number;
  merkle_root: string;
  encoding_version: number;
  sealed_at: number;
  hash: string;
  signature: string;
  signing_key_id: string;
  signing_algorithm: string;
}

export interface AnchorRecord {
  id: string;
  block_id: string;
  kind: AnchorKind;
  status: AnchorStatus;
  attempt: number;
  reference: string | null;
  head_hash: string;
  detail: string | null;
  created_at: number;
}

export interface KeyRecord {
  key_id: string;
  algorithm: string;
  public_key: string;
  valid_from: number;
  valid_to: number | null;
  previous_key_id: string | null;
  rotation_signature: string | null;
  encoding_version: number;
}

export interface ProofRecord {
  ws_seq: number;
  leaf_index: number;
  block_id: string;
  siblings: InclusionStep[];
}

export interface ProofBundle {
  version: number;
  generated_at: number;
  workspace_id: string;
  case_id: string;
  entries: EntryRecord[];
  proofs: ProofRecord[];
  blocks: BlockRecord[];
  anchors: AnchorRecord[];
  keys: KeyRecord[];
  unsealed_entries: number;
}

export interface StoredEntry extends HashedEntry {
  id: string;
}

export interface StoredBlock extends SealedBlock {
  id: string;
}

export function toEntryRecord(entry: StoredEntry): EntryRecord {
  return {
    id: entry.id,
    workspace_id: entry.workspaceId,
    case_id: entry.caseId,
    investigation_id: entry.investigationId,
    seq: entry.seq,
    ws_seq: entry.wsSeq,
    kind: entry.kind,
    tool: entry.tool,
    tool_version_id: entry.toolVersionId,
    created_at: entry.createdAt,
    input_hash: entry.inputHash,
    output_hash: entry.outputHash,
    payload_hash: entry.payloadHash,
    prev_hash: entry.prevHash,
    ws_prev_hash: entry.wsPrevHash,
    hash: entry.hash,
    encoding_version: entry.encodingVersion,
  };
}

export function toBlockRecord(block: StoredBlock): BlockRecord {
  return {
    id: block.id,
    workspace_id: block.workspaceId,
    block_no: block.blockNo,
    prev_block_hash: block.prevBlockHash,
    first_ws_seq: block.firstWsSeq,
    last_ws_seq: block.lastWsSeq,
    entry_count: block.entryCount,
    merkle_root: block.merkleRoot,
    encoding_version: block.encodingVersion,
    sealed_at: block.sealedAt,
    hash: block.hash,
    signature: block.signature,
    signing_key_id: block.signingKeyId,
    signing_algorithm: block.signingAlgorithm,
  };
}

export function toKeyRecord(key: TrustedKey): KeyRecord {
  return {
    key_id: key.keyId,
    algorithm: key.algorithm,
    public_key: key.publicKey,
    valid_from: key.validFrom,
    valid_to: key.validTo,
    previous_key_id: key.previousKeyId,
    rotation_signature: key.rotationSignature,
    encoding_version: key.encodingVersion,
  };
}

export async function buildProofBundle(input: {
  workspaceId: string;
  caseId: string;
  generatedAt: number;
  caseEntries: readonly StoredEntry[];
  blocks: readonly { block: StoredBlock; entryHashes: readonly string[] }[];
  keys: readonly TrustedKey[];
  anchors?: readonly AnchorRecord[];
}): Promise<ProofBundle> {
  const entries = [...input.caseEntries].sort((a, b) => a.wsSeq - b.wsSeq);
  const proofs: ProofRecord[] = [];
  const used = new Map<string, StoredBlock>();
  for (const entry of entries) {
    const sealed = input.blocks.find(
      ({ block }) => entry.wsSeq >= block.firstWsSeq && entry.wsSeq <= block.lastWsSeq,
    );
    if (!sealed) continue;
    const leafIndex = entry.wsSeq - sealed.block.firstWsSeq;
    proofs.push({
      ws_seq: entry.wsSeq,
      leaf_index: leafIndex,
      block_id: sealed.block.id,
      siblings: await inclusionProof(sealed.entryHashes, leafIndex),
    });
    used.set(sealed.block.id, sealed.block);
  }
  const blocks = [...used.values()].sort((a, b) => a.blockNo - b.blockNo);
  const keys = [...input.keys].sort((a, b) => a.validFrom - b.validFrom);
  return {
    version: PROOF_BUNDLE_VERSION,
    generated_at: input.generatedAt,
    workspace_id: input.workspaceId,
    case_id: input.caseId,
    entries: entries.map(toEntryRecord),
    proofs,
    blocks: blocks.map(toBlockRecord),
    anchors: (input.anchors ?? []).filter((anchor) => used.has(anchor.block_id)),
    keys: keys.map(toKeyRecord),
    unsealed_entries: entries.length - proofs.length,
  };
}
