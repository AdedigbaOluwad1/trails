import type { ActionDefinition, CaseTypeDefinition, ToolDefinition } from '~/api/generated/model';
import { validateRules } from './rules';

const SNAKE = /^[a-z][a-z0-9_]{1,63}$/;
export const BINDING_SOURCE =
  /^(?:case\.[a-z][a-z0-9_.]*|tool\.[a-z][a-z0-9_]*\.[A-Za-z0-9_.]+|action\.id)$/;
export const INTERNAL_OPERATIONS = ['escalate', 'reject', 'close', 'assign', 'note'] as const;

export type DefinitionErrors = Record<string, string>;

export function validateDefinition(def: CaseTypeDefinition): DefinitionErrors {
  const errors: DefinitionErrors = {};
  const name = def.name.trim();
  if (name.length < 2 || name.length > 100) errors.name = 'Use 2 to 100 characters.';
  const instructions = def.instructions.trim();
  if (instructions.length < 10 || instructions.length > 8000) {
    errors.instructions = 'Give the agent 10 to 8000 characters of instructions.';
  }
  if (!Number.isInteger(def.sla_hours) || def.sla_hours < 1 || def.sla_hours > 24 * 90) {
    errors.sla_hours = 'Between 1 and 2160 hours.';
  }

  const fieldKeys = new Set<string>();
  def.intake.fields.forEach((field, index) => {
    if (!SNAKE.test(field.key))
      errors[`intake.${index}.key`] = 'Use lowercase letters, digits and underscores.';
    else if (fieldKeys.has(field.key)) errors[`intake.${index}.key`] = 'Field keys must be unique.';
    fieldKeys.add(field.key);
    if (field.label.trim() === '') errors[`intake.${index}.label`] = 'Add a label.';
    if (field.type === 'enum' && (field.enum ?? []).length === 0) {
      errors[`intake.${index}.enum`] = 'List the allowed values.';
    }
    if (field.pattern !== undefined && field.pattern !== '') {
      try {
        new RegExp(field.pattern);
      } catch {
        errors[`intake.${index}.pattern`] = 'This is not a valid pattern.';
      }
    }
    if (
      field.max_length !== undefined &&
      (!Number.isInteger(field.max_length) || field.max_length < 1 || field.max_length > 5000)
    ) {
      errors[`intake.${index}.max_length`] = 'Between 1 and 5000.';
    }
  });
  if (def.intake.fields.length === 0) errors.intake = 'Add at least one intake field.';
  if (def.intake.amount_field && !fieldKeys.has(def.intake.amount_field)) {
    errors.amount_field = 'Name one of the intake fields.';
  }
  if (def.intake.reference_field && !fieldKeys.has(def.intake.reference_field)) {
    errors.reference_field = 'Name one of the intake fields.';
  }

  if (def.tools.length === 0) errors.tools = 'Choose at least one tool.';

  const outcomeKeys = new Set<string>();
  def.outcomes.forEach((outcome, index) => {
    if (!SNAKE.test(outcome.key))
      errors[`outcomes.${index}.key`] = 'Use lowercase letters, digits and underscores.';
    else if (outcomeKeys.has(outcome.key))
      errors[`outcomes.${index}.key`] = 'Outcome keys must be unique.';
    outcomeKeys.add(outcome.key);
    if (outcome.label.trim() === '') errors[`outcomes.${index}.label`] = 'Add a label.';
  });
  if (def.outcomes.length < 2) errors.outcomes = 'Define at least two outcomes.';

  validateActions(def, outcomeKeys, errors);

  Object.assign(errors, validateRules(def.rules ?? []));
  if (def.default && !SNAKE.test(def.default.reason)) {
    errors.default_reason = 'Use lowercase letters, digits and underscores.';
  }
  return errors;
}

export function factsFor(def: CaseTypeDefinition, tools: readonly ToolDefinition[]): string[] {
  const facts = new Set<string>([
    'decision.confidence',
    'decision.outcome',
    'case.amount_minor',
    ...def.intake.fields.map((field) => `case.${field.key}`),
  ]);
  for (const tool of tools) {
    if (!def.tools.some((ref) => ref.name === tool.name)) continue;
    for (const field of tool.response.fields) facts.add(`tool.${tool.name}.${field.path}`);
  }
  return [...facts].sort();
}

function validateActions(
  def: CaseTypeDefinition,
  outcomeKeys: Set<string>,
  errors: DefinitionErrors,
) {
  const toolNames = new Set(def.tools.map((t) => t.name));
  const keys = new Set<string>();
  (def.actions ?? []).forEach((action, index) => {
    const at = `actions.${index}`;
    if (!SNAKE.test(action.key))
      errors[`${at}.key`] = 'Use lowercase letters, digits and underscores.';
    else if (keys.has(action.key)) errors[`${at}.key`] = 'Action keys must be unique.';
    keys.add(action.key);
    if (!outcomeKeys.has(action.on_outcome)) {
      errors[`${at}.on_outcome`] = "Choose one of this case type's outcomes.";
    }
    if ((action.description ?? '').length > 300)
      errors[`${at}.description`] = 'At most 300 characters.';
    if (action.kind !== 'external') return;
    if (!SNAKE.test(action.delivery.endpoint)) {
      errors[`${at}.endpoint`] = 'Use the name of a webhook endpoint from Settings.';
    }
    Object.entries(action.params).forEach(([name, binding]) => {
      if (!SNAKE.test(name))
        errors[`${at}.params.${name}`] = 'Use lowercase letters, digits and underscores.';
      else if ('from' in binding && !BINDING_SOURCE.test(binding.from)) {
        errors[`${at}.params.${name}`] = 'Use case.<field>, tool.<tool>.<path> or action.id.';
      }
    });
    if (action.confirm_with) {
      if (!toolNames.has(action.confirm_with.tool)) {
        errors[`${at}.confirm_tool`] = 'Confirm with a tool that this case type uses.';
      }
      if (action.confirm_with.expect.path.trim() === '') {
        errors[`${at}.confirm_path`] = 'Name the field to check.';
      }
    }
    if (
      action.max_amount_minor !== undefined &&
      (!Number.isInteger(action.max_amount_minor) || action.max_amount_minor < 0)
    ) {
      errors[`${at}.max_amount_minor`] = 'Enter a whole number of kobo, zero or more.';
    }
  });
}

export function newAction(kind: ActionDefinition['kind'], outcome: string): ActionDefinition {
  return kind === 'external'
    ? {
        key: '',
        on_outcome: outcome,
        kind: 'external',
        delivery: { type: 'webhook', endpoint: '' },
        params: {},
        requires_approval: true,
      }
    : {
        key: '',
        on_outcome: outcome,
        kind: 'internal',
        operation: 'escalate',
        requires_approval: false,
      };
}

export function bindingText(
  binding: { from: string } | { const: string | number | boolean | null },
) {
  return 'from' in binding ? binding.from : String(binding.const);
}
