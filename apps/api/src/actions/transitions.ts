import { ID_PREFIXES, type ActionState } from '@trails/shared';
import { canonicalJson } from '../ledger/canonical';
import { appendEntry } from '../ledger/writer';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import {
  insertActionEvent,
  listActionEvents,
  type ActionEventRow,
  type CaseActionRow,
} from '../db/repos/caseActions';
import { HttpError } from '../errors';

export const TRANSITIONS: Record<ActionState, readonly ActionState[]> = {
  proposed: ['awaiting_approval', 'approved', 'shadow', 'rejected'],
  awaiting_approval: ['approved', 'rejected'],
  approved: ['sent', 'failed', 'confirmed'],
  sent: ['confirmed', 'failed'],
  failed: ['retrying', 'failed_final'],
  retrying: ['sent', 'failed', 'failed_final'],
  rejected: [],
  shadow: [],
  confirmed: [],
  failed_final: [],
};

export interface TransitionContext {
  db: Db;
  scope: Scope;
  now?: () => number;
}

export function stateOf(events: readonly { state: ActionState }[]): ActionState {
  return events[events.length - 1]?.state ?? 'proposed';
}

export async function transitionAction(
  ctx: TransitionContext,
  action: CaseActionRow,
  to: ActionState,
  actor: string,
  options: { reason?: string; detail?: Record<string, unknown> } = {},
): Promise<ActionEventRow> {
  const events = await listActionEvents(ctx.db, ctx.scope, action.id);
  const from = stateOf(events);
  if (events.length > 0 && !TRANSITIONS[from].includes(to)) {
    throw new HttpError(409, 'invalid_state', `An action in ${from} cannot move to ${to}.`);
  }
  const now = (ctx.now ?? Date.now)();
  const entry = await appendEntry(
    ctx.db,
    ctx.scope,
    {
      kind: 'action_transition',
      caseId: action.caseId,
      investigationId: action.investigationId,
      payload: {
        action_id: action.id,
        action_key: action.actionKey,
        from: events.length === 0 ? null : from,
        to,
        actor,
        reason: options.reason ?? null,
        payload_hash: action.payloadHash,
      },
    },
    { now: ctx.now },
  );
  const row = {
    id: newId(ID_PREFIXES.actionEvent, now),
    actionId: action.id,
    seq: events.length + 1,
    state: to,
    actor,
    reason: options.reason ?? null,
    payloadHash: action.payloadHash,
    ledgerEntryId: entry.id,
    detailJson: options.detail ? canonicalJson(options.detail) : null,
    createdAt: now,
  };
  try {
    await insertActionEvent(ctx.db, ctx.scope, row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'invalid_state', 'That action was changed by someone else.');
    }
    throw error;
  }
  return { ...row, workspaceId: ctx.scope.workspaceId };
}
