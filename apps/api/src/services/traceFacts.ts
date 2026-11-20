import type { ResponseField } from '../gateway/shape';

export type FactValue = string | number | boolean | null;

export interface TraceFact {
  path: string;
  label: string;
  kind: NonNullable<ResponseField['kind']>;
  value: FactValue;
  masked: boolean;
  documented: boolean;
}

function scalarOf(value: unknown): FactValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : null;
}

export function factsFrom(output: unknown, fields: readonly ResponseField[]): TraceFact[] {
  const shaped =
    output && typeof output === 'object' && !Array.isArray(output)
      ? (output as Record<string, unknown>)
      : {};
  const documented = fields
    .filter((field) => field.path in shaped)
    .map((field) => ({
      path: field.path,
      label: field.label ?? field.meaning,
      kind: field.kind ?? 'text',
      value: scalarOf(shaped[field.path]),
      masked: field.mask !== undefined && field.mask !== 'none',
      documented: true,
    }));
  const known = new Set(fields.map((field) => field.path));
  const other = Object.keys(shaped)
    .filter((path) => !known.has(path))
    .sort()
    .map((path) => ({
      path,
      label: path,
      kind: 'text' as const,
      value: scalarOf(shaped[path]),
      masked: false,
      documented: false,
    }));
  return [...documented, ...other];
}
