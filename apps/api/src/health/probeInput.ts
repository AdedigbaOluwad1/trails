import type { z } from '@hono/zod-openapi';
import type { toolDefinitionSchema } from '../schemas/tools';

type ToolDefinition = z.infer<typeof toolDefinitionSchema>;
type Scalar = string | number | boolean;

export function probeFactNames(definition: ToolDefinition): string[] {
  const names = new Set<string>();
  for (const [name, input] of Object.entries(definition.inputs)) {
    if (!input.bind) names.add(name);
    else if ('from' in input.bind) names.add(input.bind.from.replace(/^case\./, ''));
  }
  for (const binding of Object.values(definition.request.query ?? {})) {
    if ('from' in binding) names.add(binding.from.replace(/^case\./, ''));
  }
  return [...names].filter((name) => /^[a-z][a-z0-9_]*$/.test(name));
}

export type ProbeField = { name: string; type: 'string' | 'integer' | 'number' | 'boolean' };

export function probeFields(definition: ToolDefinition): ProbeField[] {
  const types = new Map<string, ProbeField['type']>();
  for (const [name, input] of Object.entries(definition.inputs)) {
    const key = input.bind && 'from' in input.bind ? input.bind.from.replace(/^case\./, '') : name;
    if (!types.has(key)) types.set(key, input.type);
  }
  return probeFactNames(definition).map((name) => ({ name, type: types.get(name) ?? 'string' }));
}

export function probeInputFrom(
  definition: ToolDefinition,
  ...samples: Record<string, Scalar>[]
): Record<string, Scalar> | null {
  const merged = Object.assign({}, ...samples) as Record<string, Scalar>;
  const names = probeFactNames(definition);
  if (names.length > 0 && !names.every((name) => name in merged)) return null;
  return Object.fromEntries(names.map((name) => [name, merged[name] as Scalar]));
}
