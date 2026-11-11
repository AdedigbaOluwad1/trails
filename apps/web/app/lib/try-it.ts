import type { ToolDefinition } from '~/api/generated/model';

export type Scalar = string | number | boolean;

export interface TryItInput {
  name: string;
  type: 'string' | 'integer' | 'number' | 'boolean';
}

export interface CaseFact {
  name: string;
  type: TryItInput['type'];
}

export function modelInputsOf(definition: ToolDefinition): TryItInput[] {
  return Object.entries(definition.inputs)
    .filter(([, input]) => input.bind === undefined)
    .map(([name, input]) => ({ name, type: input.type }));
}

export function caseFactsOf(definition: ToolDefinition): { facts: CaseFact[]; nested: string[] } {
  const found = new Map<string, TryItInput['type']>();
  const nested = new Set<string>();
  const add = (source: string, type: TryItInput['type']) => {
    const name = source.replace(/^case\./, '');
    if (name.includes('.')) nested.add(source);
    else if (!found.has(name)) found.set(name, type);
  };
  for (const input of Object.values(definition.inputs)) {
    if (input.bind && 'from' in input.bind) add(input.bind.from, input.type);
  }
  for (const binding of Object.values(definition.request.query ?? {})) {
    if ('from' in binding) add(binding.from, 'string');
  }
  return {
    facts: [...found].map(([name, type]) => ({ name, type })),
    nested: [...nested],
  };
}

export function coerce(raw: string, type: TryItInput['type']): Scalar {
  const text = raw.trim();
  if (type === 'integer' || type === 'number') return Number(text);
  if (type === 'boolean') return text.toLowerCase() === 'true';
  return text;
}

export function isBlank(value: string | undefined): boolean {
  return (value ?? '').trim() === '';
}

export function initialValues(
  names: string[],
  ...sources: (Record<string, unknown> | undefined)[]
): Record<string, string> {
  return Object.fromEntries(
    names.map((name) => {
      const hit = sources.find((source) => source && source[name] !== undefined);
      return [name, hit ? String(hit[name]) : ''];
    }),
  );
}
