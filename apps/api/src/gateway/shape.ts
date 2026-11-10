import { maskAccount, maskName } from '../agent/tools/mask';
import type { ToolDefinitionData } from './inputs';

export type ResponseField = ToolDefinitionData['response']['fields'][number];

export interface Drift {
  path: string;
  problem: 'missing' | 'wrong_type' | 'unexpected_value';
}

const MAX_STRING_CHARS = 500;

export function readPath(root: unknown, path: string): unknown {
  let current = root;
  for (const token of path.match(/[A-Za-z0-9_]+|\[\d+\]/g) ?? []) {
    if (current === null || typeof current !== 'object') return undefined;
    const key = token.startsWith('[') ? Number(token.slice(1, -1)) : token;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

function maskEmail(value: string): string {
  const at = value.lastIndexOf('@');
  if (at < 1) return '****';
  return `${value.charAt(0)}***${value.slice(at)}`;
}

function maskLast4(value: string): string {
  const tail = value.replace(/\s/g, '').slice(-4);
  return tail.length === 4 ? `****${tail}` : '****';
}

export function applyMask(mask: ResponseField['mask'], value: unknown): unknown {
  if (value === null || value === undefined || mask === undefined || mask === 'none') return value;
  if (mask === 'full') return '[redacted]';
  const text = String(value);
  if (mask === 'email') return maskEmail(text);
  if (mask === 'name') return maskName(text);
  if (mask === 'phone' || mask === 'last4') return maskLast4(text);
  return maskAccount(text);
}

function kindMatches(kind: ResponseField['kind'], value: unknown): boolean {
  switch (kind) {
    case 'number':
    case 'money_minor':
      return typeof value === 'number';
    case 'boolean':
      return typeof value === 'boolean';
    case 'text':
    case 'timestamp':
    case 'identifier':
      return typeof value === 'string' || typeof value === 'number';
    default:
      return true;
  }
}

export interface Shaped {
  output: Record<string, unknown>;
  drift: Drift[];
}

export function shapeResponse(fields: ResponseField[], body: unknown): Shaped {
  const output: Record<string, unknown> = {};
  const drift: Drift[] = [];
  for (const field of fields) {
    const value = readPath(body, field.path);
    if (value === undefined) {
      drift.push({ path: field.path, problem: 'missing' });
      continue;
    }
    if (value !== null && typeof value === 'object') {
      drift.push({ path: field.path, problem: 'wrong_type' });
      continue;
    }
    if (value !== null && !kindMatches(field.kind, value)) {
      drift.push({ path: field.path, problem: 'wrong_type' });
      continue;
    }
    if (field.enum && !field.enum.includes(value as never)) {
      drift.push({ path: field.path, problem: 'unexpected_value' });
    }
    const masked = applyMask(field.mask, value);
    output[field.path] =
      typeof masked === 'string' && masked.length > MAX_STRING_CHARS
        ? `${masked.slice(0, MAX_STRING_CHARS)}…`
        : masked;
  }
  return { output, drift };
}
