import type { z } from '@hono/zod-openapi';
import type { toolDefinitionSchema } from '../schemas/tools';

export type ToolDefinitionData = z.infer<typeof toolDefinitionSchema>;
export type ToolInputSpec = ToolDefinitionData['inputs'][string];
export type CaseFacts = Record<string, unknown>;
export type InputValue = string | number | boolean;

export class InputError extends Error {
  constructor(
    readonly code:
      | 'unknown_argument'
      | 'bound_argument'
      | 'missing_argument'
      | 'wrong_type'
      | 'not_allowed'
      | 'too_long'
      | 'pattern_mismatch'
      | 'unsafe_value'
      | 'case_field_missing',
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'InputError';
  }
}

export const DEFAULT_MAX_LENGTH = 200;

function lookup(facts: CaseFacts, dotted: string): unknown {
  let current: unknown = facts;
  for (const part of dotted.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function caseValue(facts: CaseFacts, source: string, field: string): InputValue {
  const value = lookup(facts, source.replace(/^case\./, ''));
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  throw new InputError('case_field_missing', field, `The case has no value for ${source}.`);
}

function hasUnsafeCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) return true;
    if (code === 0x2028 || code === 0x2029 || (code >= 0x202a && code <= 0x202e)) return true;
    if (code === 0x2066 || code === 0x2067 || code === 0x2068 || code === 0x2069) return true;
  }
  return false;
}

function checkString(name: string, spec: ToolInputSpec, value: string) {
  if (value === '' || value === '.' || value === '..' || hasUnsafeCharacters(value)) {
    throw new InputError('unsafe_value', name, `${name} contains a value that cannot be used.`);
  }
  if (value.length > (spec.max_length ?? DEFAULT_MAX_LENGTH)) {
    throw new InputError('too_long', name, `${name} is too long.`);
  }
  if (spec.pattern && !new RegExp(`^(?:${spec.pattern})$`, 'u').test(value)) {
    throw new InputError('pattern_mismatch', name, `${name} does not have the expected format.`);
  }
}

function coerce(name: string, spec: ToolInputSpec, raw: unknown): InputValue {
  switch (spec.type) {
    case 'string':
      if (typeof raw !== 'string')
        throw new InputError('wrong_type', name, `${name} must be text.`);
      checkString(name, spec, raw);
      return raw;
    case 'integer':
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
        throw new InputError('wrong_type', name, `${name} must be a whole number.`);
      }
      return raw;
    case 'number':
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        throw new InputError('wrong_type', name, `${name} must be a number.`);
      }
      return raw;
    case 'boolean':
      if (typeof raw !== 'boolean') {
        throw new InputError('wrong_type', name, `${name} must be true or false.`);
      }
      return raw;
  }
}

export function modelInputNames(definition: ToolDefinitionData): string[] {
  return Object.entries(definition.inputs)
    .filter(([, spec]) => spec.bind === undefined)
    .map(([name]) => name);
}

export function resolveInputs(
  definition: ToolDefinitionData,
  modelArguments: Record<string, unknown>,
  facts: CaseFacts,
): Record<string, InputValue> {
  const resolved: Record<string, InputValue> = {};
  for (const name of Object.keys(modelArguments)) {
    const spec = definition.inputs[name];
    if (!spec)
      throw new InputError('unknown_argument', name, `${name} is not an input of this tool.`);
    if (spec.bind) {
      throw new InputError(
        'bound_argument',
        name,
        `${name} is filled from the case and cannot be set.`,
      );
    }
  }
  for (const [name, spec] of Object.entries(definition.inputs)) {
    if (spec.bind) {
      const value =
        'from' in spec.bind
          ? caseValue(facts, spec.bind.from, name)
          : (spec.bind.const as InputValue);
      resolved[name] = coerce(name, { ...spec, pattern: undefined, max_length: 1_000 }, value);
      continue;
    }
    if (!(name in modelArguments)) {
      throw new InputError('missing_argument', name, `${name} is required.`);
    }
    const value = coerce(name, spec, modelArguments[name]);
    if (spec.enum && !spec.enum.includes(value)) {
      throw new InputError('not_allowed', name, `${name} is not one of the allowed values.`);
    }
    resolved[name] = value;
  }
  return resolved;
}
