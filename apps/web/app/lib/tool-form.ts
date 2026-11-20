import type { ToolDefinition, ToolInput, ToolResponseField } from '~/api/generated/model';

export type InputSource = 'model' | 'case' | 'const';
export type QuerySource = 'case' | 'const' | 'input';
export type FieldKind = NonNullable<ToolResponseField['kind']>;
type Scalar = string | number | boolean | null;
type QueryMap = NonNullable<ToolDefinition['request']['query']>;

export interface InputRow {
  name: string;
  type: ToolInput['type'];
  description: string;
  source: InputSource;
  bindValue: string;
  enumValues: string;
  pattern: string;
  maxLength: string;
}

export interface QueryRow {
  name: string;
  source: QuerySource;
  value: string;
  constKind: 'string' | 'number' | 'boolean';
}

export interface FieldRow {
  path: string;
  meaning: string;
  label: string;
  mask: NonNullable<ToolResponseField['mask']>;
  kind: FieldKind | 'none';
  enum?: Scalar[];
  timeline?: ToolResponseField['timeline'];
}

export interface ToolForm {
  name: string;
  description: string;
  connection: string;
  path: string;
  query: QueryRow[];
  inputs: InputRow[];
  example: string;
  fields: FieldRow[];
  maxBytes: string;
  cacheSeconds: string;
  timeoutMs: string;
  perMinute: string;
  probeIntervalSeconds: string;
  probe: Record<string, string>;
}

export interface ProbeName {
  name: string;
  type: ToolInput['type'];
}

export type FormErrors = Record<string, string>;

export const FIELD_KINDS: FieldKind[] = [
  'text',
  'number',
  'boolean',
  'money_minor',
  'timestamp',
  'identifier',
];

const NAME = /^[a-z][a-z0-9_]{1,63}$/;
const PATH = /^\/[A-Za-z0-9._~\-/{}]*$/;
const FIELD_PATH = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+|\[\d+\])*$/;
const CASE_FACT = /^case\.[a-z][a-z0-9_.]*$/;
const QUERY_NAME = /^[A-Za-z0-9_.-]{1,40}$/;

export function emptyForm(): ToolForm {
  return {
    name: '',
    description: '',
    connection: '',
    path: '/',
    query: [],
    inputs: [],
    example: '{\n  "data": {}\n}',
    fields: [{ path: '', meaning: '', label: '', mask: 'none', kind: 'none' }],
    maxBytes: '65536',
    cacheSeconds: '0',
    timeoutMs: '8000',
    perMinute: '60',
    probeIntervalSeconds: '300',
    probe: {},
  };
}

export function probeNamesOf(form: Pick<ToolForm, 'inputs' | 'query'>): ProbeName[] {
  const found = new Map<string, ToolInput['type']>();
  const add = (name: string, type: ToolInput['type']) => {
    if (/^[a-z][a-z0-9_]*$/.test(name) && !found.has(name)) found.set(name, type);
  };
  for (const row of form.inputs) {
    if (!NAME.test(row.name)) continue;
    if (row.source === 'model') add(row.name, row.type);
    else if (row.source === 'case' && CASE_FACT.test(row.bindValue)) {
      add(row.bindValue.replace(/^case\./, ''), row.type);
    }
  }
  for (const row of form.query) {
    if (row.source === 'case' && CASE_FACT.test(row.value)) {
      add(row.value.replace(/^case\./, ''), 'string');
    }
  }
  return [...found].map(([name, type]) => ({ name, type }));
}

function constKindOf(value: unknown): QueryRow['constKind'] {
  return typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string';
}

export function formFromDefinition(def: ToolDefinition): ToolForm {
  const query: QueryRow[] = Object.entries(def.request.query ?? {}).map(([name, binding]) =>
    'from' in binding
      ? { name, source: 'case', value: binding.from, constKind: 'string' }
      : 'input' in binding
        ? { name, source: 'input', value: binding.input, constKind: 'string' }
        : {
            name,
            source: 'const',
            value: String(binding.const),
            constKind: constKindOf(binding.const),
          },
  );
  const inputs: InputRow[] = Object.entries(def.inputs).map(([name, input]) => ({
    name,
    type: input.type,
    description: input.description ?? '',
    source: input.bind ? ('from' in input.bind ? 'case' : 'const') : 'model',
    bindValue: input.bind
      ? 'from' in input.bind
        ? input.bind.from
        : String(input.bind.const)
      : '',
    enumValues: input.enum?.map(String).join(', ') ?? '',
    pattern: input.pattern ?? '',
    maxLength: input.max_length === undefined ? '' : String(input.max_length),
  }));
  const probe = Object.fromEntries(
    Object.entries(def.health?.probe_input ?? {}).map(([name, value]) => [name, String(value)]),
  );
  return {
    name: def.name,
    description: def.description,
    connection: def.connection,
    path: def.request.path,
    query,
    inputs,
    example: JSON.stringify(def.response.example, null, 2),
    fields: def.response.fields.map((f) => ({
      path: f.path,
      meaning: f.meaning,
      label: f.label ?? '',
      mask: f.mask ?? 'none',
      kind: f.kind ?? 'none',
      ...(f.enum ? { enum: f.enum } : {}),
      ...(f.timeline ? { timeline: f.timeline } : {}),
    })),
    maxBytes: String(def.response.max_bytes ?? 65_536),
    cacheSeconds: String(def.response.cache_seconds ?? 0),
    timeoutMs: String(def.limits?.timeout_ms ?? 8000),
    perMinute: String(def.limits?.per_minute ?? 60),
    probeIntervalSeconds: String(def.health?.interval_seconds ?? 300),
    probe,
  };
}

function numberIn(raw: string, min: number, max: number) {
  const value = Number(raw);
  return raw.trim() !== '' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
}

function scalarFor(raw: string, type: ToolInput['type']): Scalar {
  if (type === 'integer' || type === 'number') return Number(raw);
  if (type === 'boolean') return raw === 'true';
  return raw;
}

export function buildDefinition(form: ToolForm): {
  definition: ToolDefinition | null;
  errors: FormErrors;
} {
  const errors: FormErrors = {};

  if (!NAME.test(form.name)) errors.name = 'Use lowercase letters, digits and underscores.';
  const description = form.description.trim();
  if (description.length < 10 || description.length > 600) {
    errors.description = 'Describe what it does in 10 to 600 characters.';
  }
  if (!form.connection) errors.connection = 'Choose a connection.';
  if (!PATH.test(form.path) || form.path.length > 300) {
    errors.path = 'Start with a slash. Use letters, digits and {name} placeholders.';
  }

  const inputs: ToolDefinition['inputs'] = {};
  const seen = new Set<string>();
  form.inputs.forEach((row, index) => {
    const key = `inputs.${index}`;
    if (!NAME.test(row.name)) {
      errors[`${key}.name`] = 'Use lowercase letters, digits and underscores.';
      return;
    }
    if (seen.has(row.name)) {
      errors[`${key}.name`] = 'Input names must be unique.';
      return;
    }
    seen.add(row.name);
    const input: ToolInput = { type: row.type };
    if (row.description.trim()) input.description = row.description.trim();
    if (row.source === 'case') {
      if (!CASE_FACT.test(row.bindValue)) {
        errors[`${key}.bind`] = 'Use a case field such as case.reference.';
        return;
      }
      input.bind = { from: row.bindValue };
    } else if (row.source === 'const') {
      if (row.bindValue === '') {
        errors[`${key}.bind`] = 'Enter the fixed value.';
        return;
      }
      input.bind = { const: scalarFor(row.bindValue, row.type) };
    } else {
      const values = row.enumValues
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      if (values.length > 0) input.enum = values.map((v) => scalarFor(v, row.type));
      if (row.pattern.trim()) {
        try {
          new RegExp(`^(?:${row.pattern.trim()})$`, 'u');
          input.pattern = row.pattern.trim();
        } catch {
          errors[`${key}.pattern`] = 'That is not a valid pattern.';
          return;
        }
      }
      if (row.maxLength.trim() !== '') {
        const length = numberIn(row.maxLength, 1, 500);
        if (length === null) {
          errors[`${key}.maxLength`] = 'Between 1 and 500.';
          return;
        }
        input.max_length = length;
      }
      if (row.type === 'string' && !input.enum && !input.pattern) {
        errors[`${key}.enum`] =
          'The model supplies this text, so list the allowed values or give a pattern.';
        return;
      }
    }
    inputs[row.name] = input;
  });

  for (const match of form.path.matchAll(/\{([a-z][a-z0-9_]*)\}/g)) {
    const name = match[1] ?? '';
    if (!inputs[name] && !errors.path) {
      errors.path = `The path uses {${name}} but there is no input with that name.`;
    }
  }

  const query: QueryMap = {};
  const queryNames = new Set<string>();
  form.query.forEach((row, index) => {
    const key = `query.${index}`;
    if (!QUERY_NAME.test(row.name)) {
      errors[`${key}.name`] = 'Use letters, digits, dots, dashes and underscores, up to 40.';
      return;
    }
    if (queryNames.has(row.name)) {
      errors[`${key}.name`] = 'Parameter names must be unique.';
      return;
    }
    queryNames.add(row.name);
    if (row.source === 'case') {
      if (!CASE_FACT.test(row.value)) {
        errors[`${key}.value`] = 'Use a case field such as case.customer_id.';
        return;
      }
      query[row.name] = { from: row.value };
    } else if (row.source === 'input') {
      if (!inputs[row.value]) {
        errors[`${key}.value`] = 'Name one of the inputs above.';
        return;
      }
      query[row.name] = { input: row.value };
    } else {
      if (row.value === '') {
        errors[`${key}.value`] = 'Enter the fixed value.';
        return;
      }
      const numeric =
        row.constKind === 'number' && row.value.trim() !== '' && !Number.isNaN(Number(row.value));
      query[row.name] = {
        const: numeric
          ? Number(row.value)
          : row.constKind === 'boolean' && (row.value === 'true' || row.value === 'false')
            ? row.value === 'true'
            : row.value,
      };
    }
  });

  let example: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(form.example);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      errors.example = 'The sample must be a JSON object.';
    } else {
      example = parsed as Record<string, unknown>;
    }
  } catch {
    errors.example = 'The sample is not valid JSON.';
  }

  const fields: ToolResponseField[] = [];
  form.fields.forEach((row, index) => {
    const key = `fields.${index}`;
    if (!FIELD_PATH.test(row.path)) {
      errors[`${key}.path`] = 'Use a path such as data.status.';
      return;
    }
    if (row.meaning.trim() === '') {
      errors[`${key}.meaning`] = 'Say what the field means.';
      return;
    }
    const field: ToolResponseField = { path: row.path, meaning: row.meaning.trim() };
    if (row.label.trim() !== '') field.label = row.label.trim();
    if (row.mask !== 'none') field.mask = row.mask;
    if (row.kind !== 'none') field.kind = row.kind;
    if (row.enum) field.enum = row.enum;
    if (row.timeline) field.timeline = row.timeline;
    fields.push(field);
  });
  if (form.fields.length === 0) errors.fields = 'List at least one field the model may see.';

  const timeout = numberIn(form.timeoutMs, 100, 30_000);
  if (timeout === null) errors.timeoutMs = 'Between 100 and 30000.';
  const perMinute = numberIn(form.perMinute, 1, 600);
  if (perMinute === null) errors.perMinute = 'Between 1 and 600.';
  const interval = numberIn(form.probeIntervalSeconds, 60, 86_400);
  if (interval === null) errors.probeIntervalSeconds = 'Between 60 and 86400.';
  const maxBytes = numberIn(form.maxBytes, 1024, 1_048_576);
  if (maxBytes === null) errors.maxBytes = 'Between 1024 and 1048576.';
  const cache = numberIn(form.cacheSeconds, 0, 3600);
  if (cache === null) errors.cacheSeconds = 'Between 0 and 3600.';

  if (
    Object.keys(errors).length > 0 ||
    timeout === null ||
    perMinute === null ||
    interval === null ||
    maxBytes === null ||
    cache === null
  ) {
    return { definition: null, errors };
  }

  const names = probeNamesOf(form);
  const complete = names.every((item) => (form.probe[item.name] ?? '').trim() !== '');
  const probe: Record<string, Scalar> = {};
  if (complete) {
    for (const item of names)
      probe[item.name] = scalarFor(form.probe[item.name]!.trim(), item.type);
  }

  return {
    errors,
    definition: {
      name: form.name,
      description,
      connection: form.connection,
      request: {
        method: 'GET',
        path: form.path,
        ...(Object.keys(query).length > 0 ? { query } : {}),
      },
      inputs,
      response: { example, fields, max_bytes: maxBytes, cache_seconds: cache },
      limits: { timeout_ms: timeout, per_minute: perMinute },
      ...(complete ? { health: { probe_input: probe, interval_seconds: interval } } : {}),
    },
  };
}
