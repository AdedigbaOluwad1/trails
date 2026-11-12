import type {
  ImportPackBody,
  PackSummary,
  PackSummaryProbeFieldsItem,
} from '~/api/generated/model';

type Scalar = string | number | boolean;

export function probeValue(field: PackSummaryProbeFieldsItem, raw: string): Scalar | null {
  const text = raw.trim();
  if (text === '') return null;
  if (field.type === 'boolean') {
    if (text === 'true') return true;
    if (text === 'false') return false;
    return null;
  }
  if (field.type === 'integer') return /^-?\d+$/.test(text) ? Number(text) : null;
  if (field.type === 'number') {
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  }
  return text;
}

export function probeSampleFrom(
  fields: PackSummaryProbeFieldsItem[],
  values: Record<string, string>,
): Record<string, Scalar> | null {
  const sample: Record<string, Scalar> = {};
  for (const field of fields) {
    const value = probeValue(field, values[field.name] ?? '');
    if (value === null) return null;
    sample[field.name] = value;
  }
  return sample;
}

export function importPackBody(
  pack: PackSummary,
  connection: string,
  values: Record<string, string>,
): ImportPackBody {
  const sample = probeSampleFrom(pack.probe_fields, values);
  return {
    connection_map: pack.connection_key ? { [pack.connection_key]: connection } : {},
    ...(sample ? { probe_sample: sample } : {}),
  };
}
