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

export function probeInputFrom(
  definition: ToolDefinition,
  ...samples: Record<string, Scalar>[]
): Record<string, Scalar> | null {
  const merged = Object.assign({}, ...samples) as Record<string, Scalar>;
  const names = probeFactNames(definition);
  if (names.length > 0 && !names.every((name) => name in merged)) return null;
  return Object.fromEntries(names.map((name) => [name, merged[name] as Scalar]));
}
