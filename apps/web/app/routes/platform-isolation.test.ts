import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV_ENTRIES } from '~/lib/nav';

const APP = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(APP, file), 'utf8');

const routesSource = read('routes.ts');
const platformBlock = routesSource.slice(routesSource.indexOf("route('platform'"));
const platformFiles = [...platformBlock.matchAll(/'(routes\/[a-z-]+\.tsx)'/g)]
  .map((m) => m[1]!)
  .filter((file, i, all) => all.indexOf(file) === i)
  .filter((file) => file !== 'routes/not-found.tsx');

const TENANT_CONTENT =
  /generated\/(cases|ledger|approvals|tools|connections|case-types|settings|intake|packs|disputes|audit|insights|actions|metrics)\/|components\/(case|safety|rules|tools|actions|connections|settings)\/|cases-table|decision-card|evidence|trace/;

describe('platform console isolation', () => {
  it('finds the platform routes', () => {
    expect(platformFiles).toEqual(
      expect.arrayContaining([
        'routes/platform-shell.tsx',
        'routes/platform-health.tsx',
        'routes/platform-tenants.tsx',
      ]),
    );
  });

  it.each(platformFiles)('%s imports nothing that can render tenant content', (file) => {
    const imports = read(file)
      .split('\n')
      .filter((line) => /^\s*(import|export)\b.*from\s/.test(line));
    const offenders = imports.filter((line) => TENANT_CONTENT.test(line));
    expect(offenders).toEqual([]);
  });

  it('never links from the platform plane to a workspace page', () => {
    for (const file of platformFiles) {
      const source = read(file);
      expect(source).not.toMatch(/\/dashboard\/(cases|ledger|approvals|tools)/);
      expect(source).not.toMatch(/useGetCase|useListCases|useGetLedger|useListApprovals/);
    }
    for (const entry of NAV_ENTRIES.filter((e) => e.plane === 'platform')) {
      expect(entry.to.startsWith('/platform')).toBe(true);
    }
    for (const entry of NAV_ENTRIES.filter((e) => e.plane === 'workspace')) {
      expect(entry.to.startsWith('/dashboard')).toBe(true);
    }
  });
});
