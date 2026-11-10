import type { ToolDefinition, ToolInput, ToolResponseField } from '~/api/generated/model';

export type InputSource = 'model' | 'case' | 'const';

export interface InputRow {
  name: string;
  type: ToolInput['type'];
  description: string;
  source: InputSource;
  bindValue: string;
  enumValues: string;
  pattern: string;
  probe: string;
}

export interface FieldRow {
  path: string;
  meaning: string;
  mask: NonNullable<ToolResponseField['mask']>;
}

export interface ToolForm {
  name: string;
  description: string;
  connection: string;
  path: string;
  inputs: InputRow[];
  example: string;
  fields: FieldRow[];
  timeoutMs: string;
  perMinute: string;
  probeIntervalSeconds: string;
}

export type FormErrors = Record<string, string>;

const NAME = /^[a-z][a-z0-9_]{1,63}$/;
const PATH = /^\/[A-Za-z0-9._~\-/{}]*$/;
const FIELD_PATH = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+|\[\d+\])*$/;
const CASE_FACT = /^case\.[a-z][a-z0-9_.]*$/;

export function emptyForm(): ToolForm {
  return {
    name: '',
    description: '',
    connection: '',
    path: '/',
    inputs: [],
    example: '{\n  "data": {}\n}',
    fields: [{ path: '', meaning: '', mask: 'none' }],
    timeoutMs: '8000',
    perMinute: '60',
    probeIntervalSeconds: '300',
  };
}

export function formFromDefinition(def: ToolDefinition): ToolForm {
  return {
    name: def.name,
    description: def.description,
    connection: def.connection,
    path: def.request.path,
    inputs: Object.entries(def.inputs).map(([name, input]) => ({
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
      probe: String(def.health?.probe_input[name] ?? ''),
    })),
    example: JSON.stringify(def.response.example, null, 2),
    fields: def.response.fields.map((f) => ({
      path: f.path,
      meaning: f.meaning,
      mask: f.mask ?? 'none',
    })),
    timeoutMs: String(def.limits?.timeout_ms ?? 8000),
    perMinute: String(def.limits?.per_minute ?? 60),
    probeIntervalSeconds: String(def.health?.interval_seconds ?? 300),
  };
}

function numberIn(raw: string, min: number, max: number) {
  const value = Number(raw);
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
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
      input.bind = {
        const:
          row.type === 'integer' || row.type === 'number'
            ? Number(row.bindValue)
            : row.type === 'boolean'
              ? row.bindValue === 'true'
              : row.bindValue,
      };
    } else {
      const values = row.enumValues
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      if (values.length > 0) input.enum = values;
      if (row.pattern.trim()) input.pattern = row.pattern.trim();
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
    if (row.mask !== 'none') field.mask = row.mask;
    fields.push(field);
  });
  if (form.fields.length === 0) errors.fields = 'List at least one field the model may see.';

  const timeout = numberIn(form.timeoutMs, 100, 30_000);
  if (timeout === null) errors.timeoutMs = 'Between 100 and 30000.';
  const perMinute = numberIn(form.perMinute, 1, 600);
  if (perMinute === null) errors.perMinute = 'Between 1 and 600.';
  const interval = numberIn(form.probeIntervalSeconds, 60, 86_400);
  if (interval === null) errors.probeIntervalSeconds = 'Between 60 and 86400.';

  if (
    Object.keys(errors).length > 0 ||
    timeout === null ||
    perMinute === null ||
    interval === null
  ) {
    return { definition: null, errors };
  }

  const probe: Record<string, string | number | boolean> = {};
  for (const row of form.inputs) {
    if (!inputs[row.name]) continue;
    probe[row.name] =
      row.type === 'integer' || row.type === 'number'
        ? Number(row.probe)
        : row.type === 'boolean'
          ? row.probe === 'true'
          : row.probe;
  }

  return {
    errors,
    definition: {
      name: form.name,
      description,
      connection: form.connection,
      request: { method: 'GET', path: form.path },
      inputs,
      response: { example, fields, max_bytes: 65_536, cache_seconds: 0 },
      limits: { timeout_ms: timeout, per_minute: perMinute },
      health: { probe_input: probe, interval_seconds: interval },
    },
  };
}
