import { appendEntry } from '../ledger/writer';
import { listEventsForActions, listWorkspaceActions } from '../db/repos/caseActions';
import { getCaseById, updateCase } from '../db/repos/cases';
import { getCaseTypeVersionById } from '../db/repos/caseTypes';
import { getLatestInvestigationForCase, updateInvestigation } from '../db/repos/investigations';
import { HttpError } from '../errors';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { proposeActions, type ExecutorDeps } from '../actions/executor';
import type { FxRateTable } from '../rules/fx';
import { stateOf, transitionAction } from '../actions/transitions';
import { emitEvent } from './webhookEvents';
import { listSteps } from '../db/repos/steps';
import { getCaseAction } from '../db/repos/caseActions';

export interface DecisionDeps extends ExecutorDeps {
  actor: string;
  fxRates?: FxRateTable;
}

const REVIEWABLE = ['awaiting_review', 'investigating'];

async function loadCase(deps: DecisionDeps, id: string) {
  const row = await getCaseById(deps.db, deps.scope, id);
  if (!row) throw new HttpError(404, 'not_found', 'That case does not exist.');
  return row;
}

async function rejectOpenActions(deps: DecisionDeps, caseId: string, reason: string) {
  const all = (await listWorkspaceActions(deps.db, deps.scope)).filter((a) => a.caseId === caseId);
  const events = await listEventsForActions(
    deps.db,
    deps.scope,
    all.map((a) => a.id),
  );
  for (const action of all) {
    if (stateOf(events.filter((e) => e.actionId === action.id)) !== 'awaiting_approval') continue;
    const fresh = await getCaseAction(deps.db, deps.scope, action.id);
    if (fresh) await transitionAction(deps, fresh, 'rejected', deps.actor, { reason });
  }
}

export async function overrideCase(
  deps: DecisionDeps,
  id: string,
  body: { outcome: string; reason: string; message_to_requester?: string },
) {
  const row = await loadCase(deps, id);
  if (!REVIEWABLE.includes(row.state)) {
    throw new HttpError(409, 'invalid_state', `A ${row.state} case cannot be overridden.`);
  }
  const version = await getCaseTypeVersionById(deps.db, deps.scope, row.caseTypeVersionId);
  const definition = caseTypeDefinitionSchema.parse(JSON.parse(version!.definitionJson));
  if (!definition.outcomes.some((o) => o.key === body.outcome)) {
    throw new HttpError(400, 'unknown_outcome', 'That outcome is not defined for this case type.', {
      field: 'outcome',
    });
  }
  const investigation = await getLatestInvestigationForCase(deps.db, deps.scope, id);
  await appendEntry(
    deps.db,
    deps.scope,
    {
      kind: 'analyst_action',
      caseId: id,
      investigationId: investigation?.id ?? null,
      payload: {
        action: 'override',
        actor: deps.actor,
        from: investigation?.outcomeKey ?? null,
        to: body.outcome,
        reason: body.reason,
      },
    },
    { now: deps.now },
  );
  await rejectOpenActions(deps, id, `Overridden: ${body.reason}`);
  if (investigation) {
    await updateInvestigation(deps.db, deps.scope, investigation.id, {
      outcomeKey: body.outcome,
      ...(body.message_to_requester ? { customerMessage: body.message_to_requester } : {}),
    });
  }
  const steps = investigation ? await listSteps(deps.db, deps.scope, investigation.id) : [];
  await proposeActions(deps, {
    caseId: id,
    investigationId: investigation?.id ?? null,
    outcome: body.outcome,
    definition,
    facts: JSON.parse(row.intakeJson) as Record<string, unknown>,
    steps,
    disposition: 'needs_review',
    evidenceValid: investigation?.evidenceValid ?? false,
    requiredToolRed: false,
    amountMinor: row.amountMinor,
    currency: row.currency,
    fxRates: deps.fxRates,
  });
}

export async function escalateCase(
  deps: DecisionDeps,
  id: string,
  body: { reason: string },
  canDecide: boolean,
) {
  const row = await loadCase(deps, id);
  if (['resolved', 'rejected', 'escalated'].includes(row.state)) {
    throw new HttpError(409, 'invalid_state', `A ${row.state} case cannot be escalated.`);
  }
  await appendEntry(
    deps.db,
    deps.scope,
    {
      kind: 'analyst_action',
      caseId: id,
      payload: {
        action: canDecide ? 'escalate' : 'escalate_request',
        actor: deps.actor,
        reason: body.reason,
      },
    },
    { now: deps.now },
  );
  if (!canDecide) return;
  await rejectOpenActions(deps, id, `Escalated: ${body.reason}`);
  await updateCase(deps.db, deps.scope, id, { state: 'escalated' }, (deps.now ?? Date.now)());
  await emitEvent(deps, { type: 'case.escalated', caseId: id, data: { reason: body.reason } });
}

export async function addNote(deps: DecisionDeps, id: string, note: string) {
  await loadCase(deps, id);
  const entry = await appendEntry(
    deps.db,
    deps.scope,
    {
      kind: 'analyst_action',
      caseId: id,
      input: { action: 'note', actor: deps.actor, note },
      payload: { action: 'note', actor: deps.actor, note },
    },
    { now: deps.now },
  );
  return { id: entry.id, author: deps.actor, note, created_at: entry.createdAt };
}

export async function revealValue(
  deps: DecisionDeps,
  id: string,
  body: { field: string; reason: string },
) {
  const row = await loadCase(deps, id);
  const intake = JSON.parse(row.intakeJson) as Record<string, unknown>;
  const value = intake[body.field];
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new HttpError(404, 'not_found', 'That value is not held on this case.');
  }
  const entry = await appendEntry(
    deps.db,
    deps.scope,
    {
      kind: 'access',
      caseId: id,
      payload: { action: 'reveal', actor: deps.actor, field: body.field, reason: body.reason },
    },
    { now: deps.now },
  );
  return { field: body.field, value: String(value), logged_at: entry.createdAt };
}
