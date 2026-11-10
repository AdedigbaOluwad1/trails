import {
  caseValue,
  InputError,
  type CaseFacts,
  type InputValue,
  type ToolDefinitionData,
} from './inputs';

export class RequestBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestBuildError';
  }
}

export interface BuiltRequest {
  method: 'GET';
  url: URL;
}

function segments(path: string): string[] {
  return path.split('/').filter((part) => part !== '');
}

export function buildRequest(
  baseUrl: string,
  definition: ToolDefinitionData,
  inputs: Record<string, InputValue>,
  facts: CaseFacts,
): BuiltRequest {
  const base = new URL(baseUrl);
  const template = definition.request.path;
  const basePath = base.pathname.replace(/\/+$/, '');

  const path = template.replace(/\{([a-z][a-z0-9_]*)\}/g, (_, name: string) => {
    const value = inputs[name];
    if (value === undefined) throw new RequestBuildError(`Missing value for {${name}}.`);
    return encodeURIComponent(String(value));
  });

  const url = new URL(base.origin);
  url.pathname = `${basePath}${path}`;

  for (const [name, binding] of Object.entries(definition.request.query ?? {})) {
    let value: InputValue;
    if ('input' in binding) {
      const input = inputs[binding.input];
      if (input === undefined) throw new RequestBuildError(`Missing value for ${binding.input}.`);
      value = input;
    } else if ('from' in binding) {
      value = caseValue(facts, binding.from, name);
    } else {
      value = binding.const as InputValue;
    }
    url.searchParams.set(name, String(value));
  }

  const expected = segments(`${basePath}${template}`).length;
  if (
    url.origin !== base.origin ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== '' ||
    !url.pathname.startsWith(`${basePath}/`) ||
    segments(url.pathname).length !== expected
  ) {
    throw new RequestBuildError('The request would leave the connection address.');
  }
  return { method: 'GET', url };
}

export { InputError };
