import { HttpError } from '../errors';
import type { CaseTypeDefinitionData } from '../agent/composer';

type Field = CaseTypeDefinitionData['intake']['fields'][number];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?)?$/;
const DEFAULT_MAX = 500;

function checkField(field: Field, value: unknown): string | null {
  const label = field.label;
  switch (field.type) {
    case 'integer':
    case 'money_minor':
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        return `${label} must be a whole number.`;
      }
      if (field.type === 'money_minor' && value < 0) return `${label} cannot be negative.`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${label} must be true or false.`;
    case 'date':
      return typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value))
        ? null
        : `${label} must be a date such as 2026-10-10.`;
    case 'enum':
      return typeof value === 'string' && (field.enum ?? []).includes(value)
        ? null
        : `${label} must be one of the listed values.`;
    case 'string': {
      if (typeof value !== 'string') return `${label} must be text.`;
      if (value.length > (field.max_length ?? DEFAULT_MAX)) return `${label} is too long.`;
      if (field.pattern && !new RegExp(`^(?:${field.pattern})$`, 'u').test(value)) {
        return `${label} does not have the expected format.`;
      }
      return null;
    }
  }
}

export function validateIntake(
  definition: CaseTypeDefinitionData,
  intake: Record<string, unknown>,
): Record<string, unknown> {
  const problems: { field: string; message: string }[] = [];
  const known = new Map(definition.intake.fields.map((f) => [f.key, f]));
  for (const key of Object.keys(intake)) {
    if (!known.has(key))
      problems.push({ field: key, message: 'This field is not part of the intake.' });
  }
  const clean: Record<string, unknown> = {};
  for (const field of definition.intake.fields) {
    const value = intake[field.key];
    if (value === undefined || value === null || value === '') {
      if (field.required)
        problems.push({ field: field.key, message: `${field.label} is required.` });
      continue;
    }
    const problem = checkField(field, value);
    if (problem) problems.push({ field: field.key, message: problem });
    else clean[field.key] = value;
  }
  if (problems.length > 0) {
    throw new HttpError(400, 'invalid_intake', problems[0]!.message, { problems });
  }
  return clean;
}
