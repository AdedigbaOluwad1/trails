import { canonicalJson } from './canonical';

export const MAX_STORED_BYTES = 4096;
const PREVIEW_CHARS = 2000;

const encoder = new TextEncoder();

export interface TruncatedValue {
  ok?: boolean;
  truncated: true;
  original_bytes: number;
  preview: string;
}

export function isTruncatedValue(value: unknown): value is TruncatedValue {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    record.truncated === true &&
    typeof record.original_bytes === 'number' &&
    typeof record.preview === 'string'
  );
}

export function limitForStorage(value: unknown): unknown {
  const canonical = canonicalJson(value);
  const bytes = encoder.encode(canonical).length;
  if (bytes <= MAX_STORED_BYTES) return value;
  const ok = (value as { ok?: unknown } | null)?.ok;
  return {
    ...(typeof ok === 'boolean' ? { ok } : {}),
    truncated: true,
    original_bytes: bytes,
    preview: canonical.slice(0, PREVIEW_CHARS),
  };
}

export function toPlainJson(value: unknown): unknown {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value) ?? 'null') as unknown;
}
