import type { CaseTypeDefinition } from '~/api/generated/model';

export const NEW_FIELD_TYPES = [
  'string',
  'integer',
  'money_minor',
  'boolean',
  'date',
  'enum',
] as const;

export type NewFieldType = (typeof NEW_FIELD_TYPES)[number];

export interface DraftField {
  key: string;
  label: string;
  type: NewFieldType;
  values?: string;
}

export interface CaseTypeDraft {
  name: string;
  key: string;
  slaHours: string;
  instructions: string;
  fields: DraftField[];
  tools: string[];
}

export const EMPTY_DRAFT: CaseTypeDraft = {
  name: '',
  key: '',
  slaHours: '48',
  instructions: '',
  fields: [{ key: '', label: '', type: 'string' }],
  tools: [],
};

export function parseValues(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

export const KEY_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
export const FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

export function keyFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function fieldKeyFromLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function validateDraft(draft: CaseTypeDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (draft.name.trim().length < 2) errors.name = 'Give it a name of at least 2 characters.';
  if (!KEY_PATTERN.test(draft.key)) {
    errors.key = 'Start with a letter. Use lowercase letters, digits and hyphens.';
  }
  const hours = Number(draft.slaHours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 24 * 90) {
    errors.slaHours = 'Enter a whole number of hours, from 1 to 2160.';
  }
  if (draft.instructions.trim().length < 10) {
    errors.instructions = 'Tell the agent what to investigate, in at least 10 characters.';
  }
  const seen = new Set<string>();
  draft.fields.forEach((field, index) => {
    if (field.label.trim() === '') errors[`fields.${index}.label`] = 'Add a label.';
    if (!FIELD_KEY_PATTERN.test(field.key)) {
      errors[`fields.${index}.key`] = 'Use lowercase letters, digits and underscores.';
    } else if (seen.has(field.key)) {
      errors[`fields.${index}.key`] = 'Keys must be unique.';
    }
    seen.add(field.key);
    if (field.type === 'enum' && parseValues(field.values ?? '').length === 0) {
      errors[`fields.${index}.values`] = 'List the allowed values, separated by commas.';
    }
  });
  if (draft.fields.length === 0) errors.fields = 'Add at least one intake field.';
  if (draft.tools.length === 0) errors.tools = 'Choose at least one tool for the agent.';
  return errors;
}

export function buildDefinition(draft: CaseTypeDraft): CaseTypeDefinition {
  return {
    key: draft.key,
    name: draft.name.trim(),
    instructions: draft.instructions.trim(),
    sla_hours: Number(draft.slaHours),
    intake: {
      fields: draft.fields.map((field) => ({
        ...(field.type === 'enum' ? { enum: parseValues(field.values ?? '') } : {}),
        key: field.key,
        label: field.label.trim(),
        type: field.type,
        required: true,
        free_text: false,
        sensitive: false,
      })),
    },
    tools: draft.tools.map((name) => ({ name, required: true })),
    outcomes: [
      { key: 'approve', label: 'Approve', auto_eligible: false, adverse: false },
      {
        key: 'needs_manual_review',
        label: 'Needs manual review',
        auto_eligible: false,
        adverse: false,
      },
    ],
    actions: [],
    rules: [],
    default: { disposition: 'needs_review', reason: 'no_rule_matched' },
  };
}
