import type { CaseTypeDefinition, ToolDefinition } from '~/api/generated/model';
import { validateRules } from './rules';

const SNAKE = /^[a-z][a-z0-9_]{1,63}$/;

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

  (def.actions ?? []).forEach((action, index) => {
    if (!outcomeKeys.has(action.on_outcome)) {
      errors[`actions.${index}`] = `Action ${action.key} needs the outcome ${action.on_outcome}.`;
    }
  });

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
