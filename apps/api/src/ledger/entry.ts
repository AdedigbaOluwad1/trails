import { LEDGER_KINDS, type LedgerKind } from '@trails/shared';
import {
  canonicalJson,
  isSha256Hex,
  isSupportedEncodingVersion,
  sha256Hex,
  ZERO_HASH,
} from './canonical';

export const ENTRY_RECORD_TYPE = 'trails.ledger.entry';

export interface LedgerEntryFields {
  encodingVersion: number;
  workspaceId: string;
  caseId: string | null;
  investigationId: string | null;
  seq: number | null;
  wsSeq: number;
  createdAt: number;
  kind: LedgerKind;
  tool: string | null;
  toolVersionId: string | null;
  inputHash: string;
  outputHash: string;
  payloadHash: string;
  prevHash: string;
  wsPrevHash: string;
}

export const ENTRY_HASH_FIELDS = [
  'encodingVersion',
  'workspaceId',
  'caseId',
  'investigationId',
  'seq',
  'wsSeq',
  'createdAt',
  'kind',
  'tool',
  'toolVersionId',
  'inputHash',
  'outputHash',
  'payloadHash',
  'prevHash',
  'wsPrevHash',
] as const satisfies readonly (keyof LedgerEntryFields)[];

export class LedgerEntryError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(`${field}: ${message}`);
    this.name = 'LedgerEntryError';
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function requireText(field: string, value: unknown): void {
  if (typeof value !== 'string' || value.length === 0) {
    throw new LedgerEntryError(field, 'must be a non-empty string');
  }
}

function requireNullableText(field: string, value: unknown): void {
  if (value !== null) requireText(field, value);
}

function requireHash(field: string, value: unknown): void {
  if (!isSha256Hex(value)) throw new LedgerEntryError(field, 'must be a SHA-256 hex digest');
}

export function assertEntryFields(fields: LedgerEntryFields): void {
  if (!isSupportedEncodingVersion(fields.encodingVersion)) {
    throw new LedgerEntryError('encodingVersion', 'is not a supported encoding version');
  }
  requireText('workspaceId', fields.workspaceId);
  requireNullableText('caseId', fields.caseId);
  requireNullableText('investigationId', fields.investigationId);
  requireNullableText('tool', fields.tool);
  requireNullableText('toolVersionId', fields.toolVersionId);
  if (!isPositiveInteger(fields.wsSeq)) {
    throw new LedgerEntryError('wsSeq', 'must be a positive integer');
  }
  if (fields.seq !== null && !isPositiveInteger(fields.seq)) {
    throw new LedgerEntryError('seq', 'must be a positive integer or null');
  }
  if ((fields.caseId === null) !== (fields.seq === null)) {
    throw new LedgerEntryError('seq', 'is set exactly when the entry belongs to a case');
  }
  if (fields.caseId === null && fields.prevHash !== ZERO_HASH) {
    throw new LedgerEntryError('prevHash', 'must be the zero hash outside a case chain');
  }
  if (!Number.isSafeInteger(fields.createdAt) || fields.createdAt < 0) {
    throw new LedgerEntryError('createdAt', 'must be epoch milliseconds');
  }
  if (!(LEDGER_KINDS as readonly string[]).includes(fields.kind)) {
    throw new LedgerEntryError('kind', 'is not a ledger entry kind');
  }
  requireHash('inputHash', fields.inputHash);
  requireHash('outputHash', fields.outputHash);
  requireHash('payloadHash', fields.payloadHash);
  requireHash('prevHash', fields.prevHash);
  requireHash('wsPrevHash', fields.wsPrevHash);
}

export function encodeEntry(fields: LedgerEntryFields): string {
  assertEntryFields(fields);
  return canonicalJson({
    record: ENTRY_RECORD_TYPE,
    encoding_version: fields.encodingVersion,
    workspace_id: fields.workspaceId,
    case_id: fields.caseId,
    investigation_id: fields.investigationId,
    seq: fields.seq,
    ws_seq: fields.wsSeq,
    created_at: fields.createdAt,
    kind: fields.kind,
    tool: fields.tool,
    tool_version_id: fields.toolVersionId,
    input_hash: fields.inputHash,
    output_hash: fields.outputHash,
    payload_hash: fields.payloadHash,
    prev_hash: fields.prevHash,
    ws_prev_hash: fields.wsPrevHash,
  });
}

export function computeEntryHash(fields: LedgerEntryFields): Promise<string> {
  return sha256Hex(encodeEntry(fields));
}
