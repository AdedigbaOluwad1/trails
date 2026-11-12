import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasMockRoute } from './handlers';

const GENERATED = path.resolve(import.meta.dirname, '../api/generated');
const GROUPS = [
  'tools/tools',
  'connections/connections',
  'case-types/case-types',
  'cases/cases',
  'approvals/approvals',
  'ledger/ledger',
  'settings/settings',
  'platform/platform',
  'session/session',
];
const NOT_MOCKED = new Set([
  'POST /intake/x1',
  'POST /cases',
  'POST /tools/x1/check',
  'POST /cases/import-csv',
  'GET /platform/break-glass/x1/cases/x1',
]);

function endpoints(file: string) {
  const source = readFileSync(path.join(GENERATED, `${file}.ts`), 'utf8');
  const urls = new Map<string, string>();
  for (const m of source.matchAll(
    /export const (get\w+Url) = [^{]*\{[\s\S]*?return `(\/api\/v1[^`]*)`/g,
  )) {
    urls.set(m[1]!, m[2]!);
  }
  const found: { method: string; path: string }[] = [];
  for (const m of source.matchAll(
    /apiFetch<[^>]*>\((get\w+Url)\([^)]*\),\s*\{[\s\S]*?method: '([A-Z]+)'/g,
  )) {
    const url = urls.get(m[1]!);
    if (!url) continue;
    found.push({
      method: m[2]!,
      path: url
        .replace(/\$\{[^}]+\}/g, 'x1')
        .split('?')[0]!
        .replace(/^\/api\/v1/, ''),
    });
  }
  return found;
}

describe('mock API matches the generated contract', () => {
  for (const group of GROUPS) {
    it(`covers every endpoint in ${group}`, () => {
      const all = endpoints(group);
      expect(all.length).toBeGreaterThan(0);
      const missing = all
        .filter((e) => !NOT_MOCKED.has(`${e.method} ${e.path}`))
        .filter((e) => !hasMockRoute(e.method, e.path))
        .map((e) => `${e.method} ${e.path}`);
      expect(missing).toEqual([]);
    });
  }
});
