const SECRET_HEADER =
  /^(authorization|proxy-authorization|x-api-key|api-key|apikey|x-auth-token|cookie)\b/i;
const SECRET_QUERY = /[?&](api[_-]?key|key|token|access[_-]?token|secret|password|auth)=/i;

export function curlSecretWarnings(command: string): string[] {
  const warnings: string[] = [];
  const headers = [
    ...command.matchAll(/(?:-H|--header)\s+(?:'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+))/g),
  ];
  const named = headers
    .map((match) => (match[1] ?? match[2] ?? match[3] ?? '').split(':')[0]?.trim() ?? '')
    .filter((name) => SECRET_HEADER.test(name));
  if (named.length > 0) {
    warnings.push(
      `The command sends ${[...new Set(named)].join(', ')}. Headers are not copied. Put the credential on the connection instead.`,
    );
  }
  if (/(?:^|\s)(-u|--user)\s/.test(command)) {
    warnings.push(
      'The command uses basic auth. It is not copied. Put the credential on the connection.',
    );
  }
  if (/(?:^|\s)(-b|--cookie)\s/.test(command)) {
    warnings.push('The command sends a cookie. It is not copied.');
  }
  if (SECRET_QUERY.test(command)) {
    warnings.push(
      'The URL carries a key or token in its query. It is kept as a fixed value in the tool, so remove it and use the connection credential.',
    );
  }
  return warnings;
}

export interface SampleRow {
  name: string;
  value: string;
}

export function sampleInputFrom(rows: SampleRow[]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const row of rows) {
    const name = row.name.trim();
    const value = row.value.trim();
    if (!name || value === '') continue;
    out[name] = value;
  }
  return out;
}

export function sampleRowsProblem(rows: SampleRow[]): string | null {
  const seen = new Set<string>();
  for (const row of rows) {
    const name = row.name.trim();
    if (name === '' && row.value.trim() === '') continue;
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(name)) {
      return 'Name each sample with lowercase letters, digits and underscores.';
    }
    if (seen.has(name)) return 'Sample names must be unique.';
    seen.add(name);
    if (row.value.trim() === '') return `Give ${name} a value from your command.`;
  }
  return null;
}
