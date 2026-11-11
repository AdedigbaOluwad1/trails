import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const srcDir = import.meta.dirname;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'migrations' ? [] : sourceFiles(full);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) && !full.includes('/test/')
      ? [full]
      : [];
  });
}

const FORBIDDEN = [
  /\.(update|delete)\(\s*(agentSteps|analystActions|accessEvents|ledgerEntries|ledgerBlocks|ledgerAnchors|actions|actionEvents|toolVersions|caseTypeVersions)\b/,
  /\b(update|delete\s+from)\s+["`]?(agent_steps|analyst_actions|access_events|ledger_entries|ledger_blocks|ledger_anchors|actions|action_events|tool_versions|case_type_versions)\b/i,
  /\.(update|delete)\(\s*schema\.(agentSteps|analystActions|accessEvents|ledgerEntries|ledgerBlocks|ledgerAnchors|actions|actionEvents|toolVersions|caseTypeVersions)\b/,
];

describe('audit tables are append-only', () => {
  it('has no UPDATE or DELETE against the audit, ledger, action and version tables in app code', () => {
    const offenders = sourceFiles(srcDir).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return FORBIDDEN.filter((re) => re.test(text)).map(() => file);
    });
    expect(offenders).toEqual([]);
  });

  it('scans a non-trivial set of files', () => {
    expect(sourceFiles(srcDir).length).toBeGreaterThan(10);
  });

  it('exposes only insert and read from the steps and actions repos', async () => {
    const steps = await import('./db/repos/steps');
    const actions = await import('./db/repos/actions');
    const events = await import('./db/repos/accessEvents');
    const ledger = await import('./db/repos/ledger');
    const names = [
      ...Object.keys(steps),
      ...Object.keys(actions),
      ...Object.keys(events),
      ...Object.keys(ledger),
    ];
    expect(names.filter((n) => /update|delete|remove|upsert/i.test(n))).toEqual([]);
  });
});
