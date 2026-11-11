import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getTableColumns } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../test/db';
import { seedInvestigation, seedPackCases } from '../test/cases';
import {
  addDispute,
  addInvestigation,
  addStep,
  addTransaction,
  seedBase,
  T0,
} from '../test/fixtures';
import * as schema from './schema';
import { listAccessEvents, accessEventInsert } from './repos/accessEvents';
import { actionInsert, listActionsForDispute } from './repos/actions';
import { listActionAudit, listInvestigationAudit } from './repos/audit';
import { getConfigRow, listConfigRows, upsertConfigRow } from './repos/config';
import { listDemoCases } from './repos/demoCases';
import {
  countCustomerDisputesSince,
  findOpenDisputeForTransaction,
  getDisputeById,
  listDisputes,
  updateDispute,
} from './repos/disputes';
import { listCasesSince, listReviewQueue, reviewTotals } from './repos/insights';
import {
  getInvestigationById,
  getLatestInvestigation,
  nextAttempt,
  updateInvestigation,
} from './repos/investigations';
import { countCasesByState, countSla, countTerminalByResolver } from './repos/metrics';
import { disputeResolutionUpdate, disputeStatusUpdate } from './repos/resolution';
import {
  countActiveAdmins,
  countStaff,
  getStaffByEmail,
  getStaffById,
  listStaff,
  staffRoleUpdate,
} from './repos/staff';
import { insertLedgerEntry } from './repos/ledger';
import { getLastStep, listSteps } from './repos/steps';
import { DEMO_SCOPE, scopeFor } from './scope';

const srcDir = join(import.meta.dirname, '..');
const reposDir = join(import.meta.dirname, 'repos');

const SCOPED_EXPORTS = Object.entries(schema)
  .filter(([, value]) => value instanceof SQLiteTable && 'workspaceId' in getTableColumns(value))
  .map(([name]) => name)
  .filter((name) => name !== 'workspaces');

const QUERY_POSITIONS = ['from', 'insert', 'update', 'delete', 'innerJoin', 'leftJoin'];

function usesScopedTable(body: string) {
  return SCOPED_EXPORTS.some((table) =>
    QUERY_POSITIONS.some((position) => new RegExp(`\\.${position}\\(\\s*${table}\\b`).test(body)),
  );
}

function functionsOf(source: string) {
  const starts = [...source.matchAll(/^export (?:async )?function (\w+)/gm)];
  return starts.map((match, index) => ({
    name: match[1] ?? '',
    body: source.slice(match.index, starts[index + 1]?.index ?? source.length),
  }));
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'migrations' ? [] : sourceFiles(full);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [full] : [];
  });
}

describe('workspace scope in repositories', () => {
  it('finds the workspace-owned tables from the schema', () => {
    expect(SCOPED_EXPORTS).toEqual(
      expect.arrayContaining([
        'disputes',
        'investigations',
        'agentSteps',
        'analystActions',
        'config',
        'staff',
        'accessEvents',
        'demoCases',
        'cases',
        'ledgerEntries',
        'actions',
      ]),
    );
    expect(SCOPED_EXPORTS).not.toContain('customers');
    expect(SCOPED_EXPORTS).not.toContain('transactions');
  });

  it('has no repository function that queries a workspace table without a scope', () => {
    const offenders: string[] = [];
    let scanned = 0;
    for (const file of readdirSync(reposDir).filter((f) => /^[A-Za-z]+\.ts$/.test(f))) {
      for (const fn of functionsOf(readFileSync(join(reposDir, file), 'utf8'))) {
        scanned += 1;
        if (!usesScopedTable(fn.body)) continue;
        if (/AcrossWorkspaces$/.test(fn.name)) continue;
        const hasParam = /scope: Scope/.test(fn.body.split('{')[0] ?? '');
        const filters = fn.body.includes('scope.workspaceId');
        if (!hasParam || !filters) offenders.push(`${file}:${fn.name}`);
      }
    }
    expect(scanned).toBeGreaterThan(30);
    expect(offenders).toEqual([]);
  });

  it('keeps cross-workspace lookups to staff and API key identity', () => {
    const names: string[] = [];
    for (const file of readdirSync(reposDir).filter((f) => /^[A-Za-z]+\.ts$/.test(f))) {
      for (const fn of functionsOf(readFileSync(join(reposDir, file), 'utf8'))) {
        if (/AcrossWorkspaces$/.test(fn.name)) names.push(`${file}:${fn.name}`);
      }
    }
    expect(names.sort()).toEqual([
      'apiKeys.ts:findActiveApiKeyByHashAcrossWorkspaces',
      'breakGlass.ts:getBreakGlassGrantAcrossWorkspaces',
      'intakeEndpoints.ts:getIntakeEndpointByIdAcrossWorkspaces',
      'platform.ts:countStaffByWorkspaceAcrossWorkspaces',
      'platform.ts:listDailyCountersAcrossWorkspaces',
      'platform.ts:listGaugesAcrossWorkspaces',
      'platform.ts:listPeriodTotalsAcrossWorkspaces',
      'platform.ts:listTenantTotalsAcrossWorkspaces',
      'staff.ts:emailOrStaffIdTakenAcrossWorkspaces',
      'staff.ts:findStaffByEmailAcrossWorkspaces',
      'staff.ts:findStaffByIdentityAcrossWorkspaces',
    ]);
  });

  it('does not query workspace tables outside the repositories', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => !file.includes('/db/') && !file.includes('/seed/'))
      .filter((file) => !file.includes('/test/'))
      .filter((file) => usesScopedTable(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('two workspaces never see each other', () => {
  const other = scopeFor('ws_other');
  let db: ReturnType<typeof createTestDb>['db'];

  beforeEach(() => {
    db = createTestDb().db;
    seedBase(db);
    addTransaction(db, 'txn_1');
    addTransaction(db, 'txn_2');
    addDispute(db, 'dsp_1', 'txn_1');
    addDispute(db, 'dsp_2', 'txn_2', { workspaceId: 'ws_other' });
    addInvestigation(db, 'inv_1', 'dsp_1');
    addInvestigation(db, 'inv_2', 'dsp_2', { workspaceId: 'ws_other' });
    addStep(db, 'inv_1', 1);
    addStep(db, 'inv_2', 1, { workspaceId: 'ws_other' });
  });

  it('reads only its own disputes', async () => {
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))?.id).toBe('dsp_1');
    expect(await getDisputeById(db, other, 'dsp_1')).toBeUndefined();
    expect((await listDisputes(db, DEMO_SCOPE)).items.map((d) => d.id)).toEqual(['dsp_1']);
    expect((await listDisputes(db, other)).items.map((d) => d.id)).toEqual(['dsp_2']);
    expect(await findOpenDisputeForTransaction(db, other, 'txn_1')).toBeUndefined();
    expect(await countCustomerDisputesSince(db, other, 'cus_1', 0)).toBe(1);
  });

  it('cannot update another workspace dispute', async () => {
    await updateDispute(db, other, 'dsp_1', { status: 'failed' }, 5);
    await disputeStatusUpdate(db, other, 'dsp_1', 'escalated', 5);
    await disputeResolutionUpdate(db, other, 'dsp_1', {
      status: 'resolved',
      action: 'none',
      resolvedBy: 'agent',
      now: 5,
    });
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))?.status).toBe('queued');
  });

  it('reads and updates only its own investigations and steps', async () => {
    expect(await getInvestigationById(db, other, 'inv_1')).toBeUndefined();
    expect((await getLatestInvestigation(db, other, 'dsp_1'))?.id).toBeUndefined();
    expect(await nextAttempt(db, other, 'dsp_1')).toBe(1);
    await updateInvestigation(db, other, 'inv_1', { status: 'failed' });
    expect((await getInvestigationById(db, DEMO_SCOPE, 'inv_1'))?.status).toBe('running');
    expect(await listSteps(db, other, 'inv_1')).toEqual([]);
    expect(await getLastStep(db, other, 'inv_1')).toBeUndefined();
    expect((await listSteps(db, DEMO_SCOPE, 'inv_1')).length).toBe(1);
  });

  it('stamps inserted rows with the scope, whatever the caller passes', async () => {
    await insertLedgerEntry(db, other, {
      id: 'stp_x',
      investigationId: 'inv_2',
      wsSeq: 2,
      kind: 'system',
      inputHash: 'i',
      outputHash: 'o',
      payloadHash: 'p',
      prevHash: 'p',
      wsPrevHash: 'p',
      hash: 'h',
      createdAt: 1,
      workspaceId: 'ws_demo',
    } as never);
    expect((await listSteps(db, other, 'inv_2')).map((s) => s.id)).toContain('stp_x');
    expect((await listSteps(db, DEMO_SCOPE, 'inv_2')).length).toBe(0);
  });

  it('keeps analyst actions and audit pages apart', async () => {
    await actionInsert(db, DEMO_SCOPE, {
      id: 'act_1',
      disputeId: 'dsp_1',
      actorEmail: 'a@b.c',
      action: 'approve',
      createdAt: 1,
    });
    expect((await listActionsForDispute(db, DEMO_SCOPE, 'dsp_1')).length).toBe(1);
    expect(await listActionsForDispute(db, other, 'dsp_1')).toEqual([]);
    const [caseId] = await seedPackCases(db, T0, [
      { n: 1, state: 'awaiting_review', createdAt: T0, dueAt: T0 + 1_000 },
    ]);
    await seedInvestigation(db, 'inv_case', caseId!);
    await insertLedgerEntry(db, DEMO_SCOPE, {
      id: 'led_action',
      caseId: caseId!,
      wsSeq: 99,
      kind: 'analyst_action',
      inputJson: JSON.stringify({ action: 'approve', actor: 'a@b.c' }),
      inputHash: 'i',
      outputHash: 'o',
      payloadHash: 'p',
      prevHash: 'p',
      wsPrevHash: 'p',
      hash: 'h',
      createdAt: T0 + 100,
    });
    expect((await listActionAudit(db, other, 1, 10)).total).toBe(0);
    expect((await listActionAudit(db, DEMO_SCOPE, 1, 10)).total).toBe(1);
    expect((await listInvestigationAudit(db, DEMO_SCOPE, 1, 10)).items.map((i) => i.id)).toEqual([
      'inv_case',
    ]);
    expect((await listInvestigationAudit(db, other, 1, 10)).total).toBe(0);
  });

  it('keeps config per workspace, with the same key in both', async () => {
    await upsertConfigRow(db, DEMO_SCOPE, {
      key: 'agent.max_steps',
      valueJson: '3',
      updatedAt: 1,
      updatedBy: 'a',
    });
    await upsertConfigRow(db, other, {
      key: 'agent.max_steps',
      valueJson: '9',
      updatedAt: 1,
      updatedBy: 'b',
    });
    expect((await getConfigRow(db, DEMO_SCOPE, 'agent.max_steps'))?.valueJson).toBe('3');
    expect((await getConfigRow(db, other, 'agent.max_steps'))?.valueJson).toBe('9');
    expect((await listConfigRows(db, other)).length).toBe(1);
  });

  it('keeps staff and access events apart', async () => {
    await db.insert(schema.staff).values({
      id: 'usr_1',
      workspaceId: 'ws_other',
      staffId: '100001',
      name: 'A',
      email: 'a@x.example',
      role: 'admin',
      status: 'active',
      createdAt: 1,
    });
    expect(await countStaff(db, DEMO_SCOPE)).toBe(0);
    expect(await countStaff(db, other)).toBe(1);
    expect(await countActiveAdmins(db, DEMO_SCOPE)).toBe(0);
    expect(await listStaff(db, DEMO_SCOPE)).toEqual([]);
    expect(await getStaffById(db, DEMO_SCOPE, 'usr_1')).toBeUndefined();
    expect(await getStaffByEmail(db, DEMO_SCOPE, 'a@x.example')).toBeUndefined();
    expect((await getStaffByEmail(db, other, 'A@x.example'))?.id).toBe('usr_1');
    await staffRoleUpdate(db, DEMO_SCOPE, 'usr_1', 'viewer');
    expect((await getStaffById(db, other, 'usr_1'))?.role).toBe('admin');

    await accessEventInsert(db, other, {
      id: 'acc_1',
      actorEmail: 'a',
      action: 'invited',
      targetEmail: 'b',
      createdAt: 1,
    });
    expect((await listAccessEvents(db, DEMO_SCOPE, 1, 10)).total).toBe(0);
    expect((await listAccessEvents(db, other, 1, 10)).total).toBe(1);
  });

  it('counts only its own cases in the dashboard and metrics queries', async () => {
    const [caseId] = await seedPackCases(db, 1_000, [
      { n: 1, state: 'queued', createdAt: 1_000, dueAt: 2_000 },
    ]);
    expect(await countCasesByState(db, DEMO_SCOPE)).toEqual([{ status: 'queued', count: 1 }]);
    expect(await countCasesByState(db, scopeFor('ws_none'))).toEqual([]);
    expect(await countTerminalByResolver(db, other)).toEqual([]);
    expect(await countSla(db, other, 0)).toEqual({ atRisk: 0, breached: 0 });
    expect((await listCasesSince(db, DEMO_SCOPE, 0)).map((c) => c.id)).toEqual([caseId]);
    expect(await listReviewQueue(db, other, 10)).toEqual([]);
    expect((await reviewTotals(db, other)).count).toBe(0);
    expect(await listDemoCases(db, other)).toEqual([]);
  });
});
