import { z } from '@hono/zod-openapi';
import { ANCHOR_KINDS, ANCHOR_STATUSES, LEDGER_KINDS } from '@trails/shared';
import { epochMs, sha256Hex } from './primitives';

export const SIGNING_ALGORITHMS = ['Ed25519', 'ECDSA-P256'] as const;

export const BREAK_REASONS = [
  'entry_hash_mismatch',
  'case_chain_broken',
  'workspace_chain_broken',
  'timestamp_backwards',
  'missing_entry',
  'merkle_root_mismatch',
  'block_link_broken',
  'signature_invalid',
  'anchor_mismatch',
] as const;

export const ledgerEntrySchema = z
  .object({
    id: z.string(),
    workspace_id: z.string(),
    case_id: z.string().nullable(),
    investigation_id: z.string().nullable(),
    seq: z.number().int().nullable(),
    ws_seq: z.number().int().positive(),
    kind: z.enum(LEDGER_KINDS),
    tool: z.string().nullable(),
    tool_version_id: z.string().nullable(),
    created_at: epochMs,
    input_hash: sha256Hex,
    output_hash: sha256Hex,
    payload_hash: sha256Hex,
    prev_hash: sha256Hex,
    ws_prev_hash: sha256Hex,
    hash: sha256Hex,
    encoding_version: z.number().int().positive(),
  })
  .openapi('LedgerEntry');

export const ledgerBlockSchema = z
  .object({
    id: z.string(),
    workspace_id: z.string(),
    block_no: z.number().int().positive(),
    prev_block_hash: sha256Hex,
    first_ws_seq: z.number().int().positive(),
    last_ws_seq: z.number().int().positive(),
    entry_count: z.number().int().positive(),
    merkle_root: sha256Hex,
    encoding_version: z.number().int().positive(),
    sealed_at: epochMs,
    hash: sha256Hex,
    signature: z.string(),
    signing_key_id: z.string(),
    signing_algorithm: z.enum(SIGNING_ALGORITHMS),
  })
  .openapi('LedgerBlock');

export const ledgerAnchorSchema = z
  .object({
    id: z.string(),
    block_id: z.string(),
    kind: z.enum(ANCHOR_KINDS),
    status: z.enum(ANCHOR_STATUSES),
    attempt: z.number().int().positive(),
    reference: z.string().nullable(),
    head_hash: sha256Hex,
    detail: z.string().nullable(),
    created_at: epochMs,
  })
  .openapi('LedgerAnchor');

export const signingKeySchema = z
  .object({
    key_id: z.string(),
    algorithm: z.enum(SIGNING_ALGORITHMS),
    public_key: z.string(),
    valid_from: epochMs,
    valid_to: epochMs.nullable(),
    previous_key_id: z.string().nullable(),
    rotation_signature: z.string().nullable(),
    encoding_version: z.number().int().positive(),
  })
  .openapi('SigningKey');

export const inclusionStepSchema = z
  .object({
    hash: sha256Hex,
    position: z.enum(['left', 'right']),
  })
  .openapi('InclusionStep');

export const inclusionProofSchema = z
  .object({
    ws_seq: z.number().int().positive(),
    leaf_index: z.number().int().nonnegative(),
    block_id: z.string(),
    siblings: z.array(inclusionStepSchema),
  })
  .openapi('InclusionProof');

export const proofBundleSchema = z
  .object({
    version: z.number().int().positive(),
    generated_at: epochMs,
    workspace_id: z.string(),
    case_id: z.string(),
    entries: z.array(ledgerEntrySchema),
    proofs: z.array(inclusionProofSchema),
    blocks: z.array(ledgerBlockSchema),
    anchors: z.array(ledgerAnchorSchema),
    keys: z.array(signingKeySchema),
    unsealed_entries: z.number().int().nonnegative(),
  })
  .openapi('ProofBundle');

export const verifyQuerySchema = z.object({
  from_ws_seq: z.coerce.number().int().positive().optional(),
  to_ws_seq: z.coerce.number().int().positive().optional(),
  case_id: z.string().optional(),
});

export const ledgerBreakSchema = z
  .object({
    ws_seq: z.number().int().positive(),
    case_id: z.string().nullable(),
    entry_id: z.string().nullable(),
    reason: z.enum(BREAK_REASONS),
    detail: z.string(),
  })
  .openapi('LedgerBreak');

export const verifyResultSchema = z
  .object({
    ok: z.boolean(),
    verified_at: epochMs,
    from_ws_seq: z.number().int().nullable(),
    to_ws_seq: z.number().int().nullable(),
    entries_checked: z.number().int().nonnegative(),
    blocks_checked: z.number().int().nonnegative(),
    anchors_checked: z.number().int().nonnegative(),
    first_break: ledgerBreakSchema.nullable(),
  })
  .openapi('VerifyResult');

export const ledgerStatusSchema = z
  .object({
    last_verified_at: epochMs.nullable(),
    last_verification_ok: z.boolean().nullable(),
    last_block: ledgerBlockSchema.nullable(),
    last_anchor_by_kind: z.array(ledgerAnchorSchema),
    unsealed_entries: z.number().int().nonnegative(),
    head_hash: sha256Hex.nullable(),
    head_ws_seq: z.number().int().nonnegative(),
  })
  .openapi('LedgerStatus');

export const ledgerEntryPageQuerySchema = z.object({
  case_id: z.string().optional(),
  kind: z.enum(LEDGER_KINDS).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});

export const ledgerEntryPageSchema = z
  .object({
    items: z.array(ledgerEntrySchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  })
  .openapi('LedgerEntryPage');
