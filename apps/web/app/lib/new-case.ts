import { nairaToMinor } from '@trails/shared';
import type { IntakeField } from '~/api/generated/model';

export type NewCaseValues = Record<string, string>;

export interface BuiltIntake {
  intake: Record<string, string | number | boolean>;
  errors: Record<string, string>;
}

const NAIRA = /^\d+(\.\d{1,2})?$/;

export function buildIntake(fields: readonly IntakeField[], values: NewCaseValues): BuiltIntake {
  const intake: Record<string, string | number | boolean> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = (values[field.key] ?? '').trim();
    const required = field.required !== false;
    if (field.type === 'boolean') {
      intake[field.key] = raw === 'true';
      continue;
    }
    if (raw === '') {
      if (required) errors[field.key] = 'This field is required.';
      continue;
    }
    if (field.type === 'integer') {
      if (!/^-?\d+$/.test(raw)) errors[field.key] = 'Enter a whole number.';
      else intake[field.key] = Number(raw);
    } else if (field.type === 'money_minor') {
      if (!NAIRA.test(raw)) errors[field.key] = 'Enter an amount in naira, for example 25000.50.';
      else intake[field.key] = nairaToMinor(Number(raw));
    } else if (field.type === 'enum') {
      if (field.enum && !field.enum.includes(raw)) errors[field.key] = 'Choose one of the options.';
      else intake[field.key] = raw;
    } else if (field.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) errors[field.key] = 'Pick a date.';
      else intake[field.key] = raw;
    } else {
      if (field.max_length && raw.length > field.max_length) {
        errors[field.key] = `Use at most ${field.max_length} characters.`;
      } else if (field.pattern && !new RegExp(field.pattern).test(raw)) {
        errors[field.key] = 'This does not match the expected format.';
      } else {
        intake[field.key] = raw;
      }
    }
  }
  return { intake, errors };
}
