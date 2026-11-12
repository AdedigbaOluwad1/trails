import type { CaseTypeDefinitionData } from '../agent/composer';
import { readPath } from '../gateway/shape';
import { HttpError } from '../errors';
import { validateIntake } from './intake';

export type MappingTransform = 'trim' | 'lowercase' | 'uppercase' | 'number';

export interface MappingEntry {
  target: string;
  path: string;
  default?: string | number | boolean;
  transform?: MappingTransform;
  join?: { path: string; separator?: string };
}

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

export function transformValue(value: unknown, transform: MappingTransform | undefined): unknown {
  if (transform === undefined || !isScalar(value)) return value;
  const text = String(value);
  if (transform === 'trim') return text.trim();
  if (transform === 'lowercase') return text.trim().toLowerCase();
  if (transform === 'uppercase') return text.trim().toUpperCase();
  const digits = text.replace(/[\s,]/g, '');
  return /^-?\d+(?:\.\d+)?$/.test(digits) ? Number(digits) : value;
}

function readEntry(payload: unknown, entry: MappingEntry): unknown {
  const first = readPath(payload, entry.path);
  if (!entry.join) return transformValue(first, entry.transform);
  const second = readPath(payload, entry.join.path);
  const parts = [first, second].filter((part) => isScalar(part) && String(part) !== '') as (
    string | number | boolean
  )[];
  if (parts.length === 0) return first;
  return transformValue(parts.map(String).join(entry.join.separator ?? ' '), entry.transform);
}

type Field = CaseTypeDefinitionData['intake']['fields'][number];

function coerce(field: Field | undefined, value: unknown): unknown {
  if (!field || typeof value !== 'string') return value;
  const text = value.trim();
  if (['integer', 'money_minor'].includes(field.type) && /^-?\d+$/.test(text)) return Number(text);
  if (field.type === 'boolean') {
    if (text.toLowerCase() === 'true') return true;
    if (text.toLowerCase() === 'false') return false;
  }
  return value;
}

export function mapPayload(
  definition: CaseTypeDefinitionData,
  mapping: readonly MappingEntry[],
  payload: unknown,
): { intake: Record<string, unknown>; errors: { field: string; message: string }[] } {
  const fields = new Map(definition.intake.fields.map((f) => [f.key, f]));
  const raw: Record<string, unknown> = {};
  for (const entry of mapping) {
    const found = readEntry(payload, entry);
    const value = found === undefined || found === null || found === '' ? entry.default : found;
    if (value === undefined) continue;
    if (typeof value === 'object') continue;
    raw[entry.target] = coerce(fields.get(entry.target), value);
  }
  try {
    return { intake: validateIntake(definition, raw), errors: [] };
  } catch (error) {
    if (error instanceof HttpError) {
      const problems = (error.details as { problems?: { field: string; message: string }[] })
        ?.problems;
      return { intake: raw, errors: problems ?? [{ field: 'intake', message: error.message }] };
    }
    throw error;
  }
}

export function checkMappingTargets(
  definition: CaseTypeDefinitionData,
  mapping: readonly MappingEntry[],
) {
  const known = new Set(definition.intake.fields.map((f) => f.key));
  const unknown = mapping.filter((m) => !known.has(m.target)).map((m) => m.target);
  if (unknown.length > 0) {
    throw new HttpError(
      400,
      'unknown_intake_field',
      `The mapping targets ${unknown[0]}, which is not an intake field of this case type.`,
      { fields: unknown },
    );
  }
}
