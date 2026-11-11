import { ID_PREFIXES } from '@trails/shared';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import { listQueuedCaseIds } from '../db/repos/cases';
import { countActiveAdmins } from '../db/repos/staff';
import {
  getSafetyProposal,
  getWorkspace,
  listPendingSafetyProposals,
  safetyProposalInsert,
  safetyProposalResolve,
  workspaceSafetyUpdate,
  type SafetyPatch,
  type SafetyProposalRow,
  type WorkspaceRow,
} from '../db/repos/workspaces';
import { HttpError } from '../errors';
import { appendEntry } from '../ledger/writer';

type Switch = 'auto_resolve_enabled' | 'auto_execute_enabled' | 'shadow_mode' | 'kill_switch';

export interface SafetyDeps {
  db: Db;
  scope: Scope;
  actor: string;
  enqueue?: (caseId: string) => Promise<void>;
  now?: () => number;
}

const SWITCH_COLUMNS = {
  auto_resolve_enabled: 'autoResolveEnabled',
  auto_execute_enabled: 'autoExecuteEnabled',
  shadow_mode: 'shadowMode',
  kill_switch: 'killSwitch',
} as const satisfies Record<Switch, keyof SafetyPatch>;

const GUARDED: readonly Switch[] = ['auto_resolve_enabled', 'auto_execute_enabled'];

function toPending(row: SafetyProposalRow) {
  return {
    id: row.id,
    switch: row.switchName as Switch,
    value: row.value,
    proposed_by: row.proposedBy,
    proposed_at: row.proposedAt,
  };
}

async function loadWorkspace(db: Db, scope: Scope): Promise<WorkspaceRow> {
  const row = await getWorkspace(db, scope);
  if (!row) throw new HttpError(404, 'not_found', 'That workspace does not exist.');
  return row;
}

function snapshot(row: WorkspaceRow) {
  return {
    auto_resolve_enabled: row.autoResolveEnabled,
    auto_execute_enabled: row.autoExecuteEnabled,
    shadow_mode: row.shadowMode,
    kill_switch: row.killSwitch,
    daily_amount_cap_minor: row.dailyAmountCapMinor,
    daily_action_limit: row.dailyActionLimit,
  };
}

export async function getSafetySettings(db: Db, scope: Scope) {
  const row = await loadWorkspace(db, scope);
  const admins = await countActiveAdmins(db, scope);
  const pending = await listPendingSafetyProposals(db, scope);
  return {
    ...snapshot(row),
    admin_count: Math.max(1, admins),
    pending_changes: pending.map(toPending),
    updated_at: row.updatedAt,
  };
}

export async function updateSafetySettings(
  deps: SafetyDeps,
  body: {
    shadow_mode?: boolean;
    kill_switch?: boolean;
    daily_amount_cap_minor?: number | null;
    daily_action_limit?: number | null;
  },
) {
  const { db, scope } = deps;
  const now = (deps.now ?? Date.now)();
  const before = await loadWorkspace(db, scope);
  const patch: SafetyPatch = {};
  if (body.shadow_mode !== undefined) patch.shadowMode = body.shadow_mode;
  if (body.kill_switch !== undefined) patch.killSwitch = body.kill_switch;
  if (body.daily_amount_cap_minor !== undefined) {
    patch.dailyAmountCapMinor = body.daily_amount_cap_minor;
  }
  if (body.daily_action_limit !== undefined) patch.dailyActionLimit = body.daily_action_limit;
  if (Object.keys(patch).length > 0) {
    await workspaceSafetyUpdate(db, scope, patch, now);
    const after = await loadWorkspace(db, scope);
    await appendEntry(
      db,
      scope,
      {
        kind: 'config_change',
        input: { actor: deps.actor, change: 'safety_settings' },
        output: { before: snapshot(before), after: snapshot(after) },
      },
      { now: deps.now },
    );
  }
  if (before.killSwitch && body.kill_switch === false) await resumeQueuedCases(deps);
  return getSafetySettings(db, scope);
}

async function resumeQueuedCases(deps: SafetyDeps) {
  if (!deps.enqueue) return;
  for (const id of await listQueuedCaseIds(deps.db, deps.scope)) {
    try {
      await deps.enqueue(id);
    } catch {
      console.error(JSON.stringify({ level: 'error', msg: 'enqueue_case_failed', case_id: id }));
    }
  }
}

async function applyProposal(
  deps: SafetyDeps,
  proposal: SafetyProposalRow,
  confirmedBy: string,
  now: number,
) {
  const { db, scope } = deps;
  const before = await loadWorkspace(db, scope);
  const column = SWITCH_COLUMNS[proposal.switchName as Switch];
  await runAtomically(db, [
    workspaceSafetyUpdate(db, scope, { [column]: proposal.value }, now),
    safetyProposalResolve(db, scope, proposal.id, {
      status: 'confirmed',
      resolvedBy: confirmedBy,
      resolvedAt: now,
    }),
  ]);
  const after = await loadWorkspace(db, scope);
  await appendEntry(
    db,
    scope,
    {
      kind: 'config_change',
      input: {
        actor: confirmedBy,
        change: 'safety_switch',
        proposal_id: proposal.id,
        switch: proposal.switchName,
        value: proposal.value,
        proposed_by: proposal.proposedBy,
        reason: proposal.reason,
      },
      output: { before: snapshot(before), after: snapshot(after) },
    },
    { now: deps.now },
  );
}

export async function proposeSafetyChange(
  deps: SafetyDeps,
  body: { switch: Switch; value: boolean; reason: string },
) {
  const { db, scope } = deps;
  const now = (deps.now ?? Date.now)();
  const workspace = await loadWorkspace(db, scope);
  const column = SWITCH_COLUMNS[body.switch];
  if (workspace[column] === body.value) {
    throw new HttpError(409, 'no_change', 'That setting already has that value.');
  }
  const pending = await listPendingSafetyProposals(db, scope);
  if (pending.some((p) => p.switchName === body.switch)) {
    throw new HttpError(409, 'proposal_pending', 'A change to that setting is already waiting.');
  }
  const admins = await countActiveAdmins(db, scope);
  const needsConfirmation = body.value && GUARDED.includes(body.switch) && admins > 1;
  const row = {
    id: newId(ID_PREFIXES.safetyProposal, now),
    switchName: body.switch,
    value: body.value,
    reason: body.reason,
    status: 'pending' as const,
    proposedBy: deps.actor,
    proposedAt: now,
    resolvedBy: null,
    resolvedAt: null,
  };
  await safetyProposalInsert(db, scope, row);
  if (!needsConfirmation) {
    await applyProposal(deps, { ...row, workspaceId: scope.workspaceId }, deps.actor, now);
  } else {
    await appendEntry(
      db,
      scope,
      {
        kind: 'config_change',
        input: {
          actor: deps.actor,
          change: 'safety_proposed',
          proposal_id: row.id,
          switch: row.switchName,
          value: row.value,
          reason: row.reason,
        },
        output: { applied: false },
      },
      { now: deps.now },
    );
  }
  return toPending({ ...row, workspaceId: scope.workspaceId });
}

export async function confirmSafetyChange(deps: SafetyDeps, id: string) {
  const { db, scope } = deps;
  const now = (deps.now ?? Date.now)();
  const proposal = await getSafetyProposal(db, scope, id);
  if (!proposal || proposal.status !== 'pending') {
    throw new HttpError(404, 'not_found', 'There is no pending change with that ID.');
  }
  if (proposal.proposedBy === deps.actor) {
    throw new HttpError(
      409,
      'same_admin',
      'A different admin has to confirm a change you proposed.',
    );
  }
  await applyProposal(deps, proposal, deps.actor, now);
  return getSafetySettings(db, scope);
}

export async function cancelSafetyChange(deps: SafetyDeps, id: string) {
  const { db, scope } = deps;
  const now = (deps.now ?? Date.now)();
  const proposal = await getSafetyProposal(db, scope, id);
  if (!proposal || proposal.status !== 'pending') {
    throw new HttpError(404, 'not_found', 'There is no pending change with that ID.');
  }
  await runAtomically(db, [
    safetyProposalResolve(db, scope, id, {
      status: 'cancelled',
      resolvedBy: deps.actor,
      resolvedAt: now,
    }),
  ]);
  await appendEntry(
    db,
    scope,
    {
      kind: 'config_change',
      input: {
        actor: deps.actor,
        change: 'safety_withdrawn',
        proposal_id: id,
        switch: proposal.switchName,
        value: proposal.value,
      },
      output: { applied: false },
    },
    { now: deps.now },
  );
}
