import { readPath } from '../gateway/shape';
import type { z } from '@hono/zod-openapi';
import type { actionBindingSchema } from '../schemas/actionDefs';

export type ActionBinding = z.infer<typeof actionBindingSchema>;
export type BoundValue = string | number | boolean;

export class BindingError extends Error {
  constructor(
    readonly code: 'forbidden_source' | 'missing_value' | 'wrong_type',
    readonly param: string,
    message: string,
  ) {
    super(message);
    this.name = 'BindingError';
  }
}

export interface BindingContext {
  actionId: string;
  facts: Record<string, unknown>;
  toolOutputs: ReadonlyMap<string, unknown>;
}

const ALLOWED_SOURCE =
  /^(?:case\.[a-z][a-z0-9_.]*|tool\.[a-z][a-z0-9_]*\.[A-Za-z0-9_.]+|action\.id)$/;

function scalar(value: unknown): BoundValue | undefined {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : undefined;
}

function resolve(source: string, context: BindingContext): unknown {
  if (source === 'action.id') return context.actionId;
  if (source.startsWith('case.')) return readPath(context.facts, source.slice('case.'.length));
  const [, tool = '', ...path] = source.split('.');
  const output = context.toolOutputs.get(tool);
  if (output === undefined) return undefined;
  const joined = path.join('.');
  if (
    output !== null &&
    typeof output === 'object' &&
    Object.prototype.hasOwnProperty.call(output, joined)
  ) {
    return (output as Record<string, unknown>)[joined];
  }
  return readPath(output, joined);
}

export function bindActionParams(
  params: Record<string, ActionBinding>,
  context: BindingContext,
): Record<string, BoundValue> {
  const bound: Record<string, BoundValue> = {};
  for (const [name, binding] of Object.entries(params)) {
    if ('const' in binding) {
      const value = scalar(binding.const);
      if (value === undefined) {
        throw new BindingError('wrong_type', name, `${name} must be a text, number or flag.`);
      }
      bound[name] = value;
      continue;
    }
    if (!ALLOWED_SOURCE.test(binding.from)) {
      throw new BindingError(
        'forbidden_source',
        name,
        `${name} cannot be taken from ${binding.from}. Use case, tool or action values only.`,
      );
    }
    const value = scalar(resolve(binding.from, context));
    if (value === undefined) {
      throw new BindingError('missing_value', name, `${name} has no value at ${binding.from}.`);
    }
    bound[name] = value;
  }
  return bound;
}
