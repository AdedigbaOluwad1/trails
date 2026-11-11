import { ID_PREFIXES, type DisputeStatus, type ResolutionAction } from '@trails/shared';
import { writeCaseFile } from '../agent/caseFile';
import { ExecutionError, executeResolution } from '../agent/executor';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { newId } from '../db/ids';
import { runAtomically } from '../db/batch';
import { actionInsert } from '../db/repos/actions';
import { getDisputeById, updateDispute } from '../db/repos/disputes';
import { customerMessageUpdate, getLatestInvestigation } from '../db/repos/investigations';
import { disputeStatusUpdate } from '../db/repos/resolution';
import { HttpError } from '../errors';
import { appendEntry } from '../ledger/writer';
import { loadDisputeDetail } from './disputeView';

export interface ActionContext {
  db: Db;
  scope: Scope;
  actor: string;
  bucket: R2Bucket | undefined;
  aiProfilesJson?: string;
  duplicateWindowMinutes: number;
  enqueue: (disputeId: string) => Promise<void>;
  now?: () => number;
}

const REVIEWABLE: DisputeStatus[] = ['awaiting_review', 'escalated'];
const FINAL: DisputeStatus[] = ['resolved', 'rejected'];

function invalidState(status: DisputeStatus) {
  return new HttpError(
    409,
    'invalid_state',
    `This action is not available while the dispute is ${status.replace('_', ' ')}.`,
    { status },
  );
}

async function loadOrThrow(ctx: ActionContext, id: string) {
  const dispute = await getDisputeById(ctx.db, ctx.scope, id);
  if (!dispute) throw new HttpError(404, 'not_found', `Dispute ${id} was not found`);
  return dispute;
}

async function view(ctx: ActionContext, id: string) {
  await refreshCaseFile(ctx, id);
  const detail = await loadDisputeDetail(ctx.db, ctx.scope, id, ctx.aiProfilesJson);
  if (!detail) throw new HttpError(404, 'not_found', `Dispute ${id} was not found`);
  return detail.body;
}

async function currentView(ctx: ActionContext, id: string) {
  const detail = await loadDisputeDetail(ctx.db, ctx.scope, id, ctx.aiProfilesJson);
  if (!detail) throw new HttpError(404, 'not_found', `Dispute ${id} was not found`);
  return detail.body;
}

async function refreshCaseFile(ctx: ActionContext, id: string) {
  try {
    await writeCaseFile(ctx.bucket, ctx.db, ctx.scope, id, {
      now: (ctx.now ?? Date.now)(),
      aiProfilesJson: ctx.aiProfilesJson,
    });
  } catch {
    console.error(
      JSON.stringify({ level: 'error', msg: 'case_file_write_failed', dispute_id: id }),
    );
  }
}

function actionRow(
  ctx: ActionContext,
  disputeId: string,
  action: 'approve' | 'override' | 'escalate' | 'edit_message' | 'retry',
  extra: { overrideAction?: ResolutionAction; reason?: string } = {},
) {
  const now = (ctx.now ?? Date.now)();
  return {
    id: newId(ID_PREFIXES.analystAction, now),
    disputeId,
    actorEmail: ctx.actor,
    action,
    overrideAction: extra.overrideAction ?? null,
    reason: extra.reason ?? null,
    createdAt: now,
  } as const;
}

async function recordOnLedger(ctx: ActionContext, record: ReturnType<typeof actionRow>) {
  await appendEntry(
    ctx.db,
    ctx.scope,
    {
      kind: 'analyst_action',
      payload: {
        action_id: record.id,
        dispute_id: record.disputeId,
        actor: record.actorEmail,
        action: record.action,
        override_action: record.overrideAction,
        reason: record.reason,
      },
    },
    { now: ctx.now },
  );
}

async function resolveWith(
  ctx: ActionContext,
  disputeId: string,
  action: ResolutionAction,
  record: ReturnType<typeof actionRow>,
  message?: string,
) {
  const now = (ctx.now ?? Date.now)();
  const investigation = await getLatestInvestigation(ctx.db, ctx.scope, disputeId);
  const extra: PromiseLike<unknown>[] = [actionInsert(ctx.db, ctx.scope, record)];
  if (message && investigation)
    extra.push(customerMessageUpdate(ctx.db, ctx.scope, investigation.id, message));

  try {
    await executeResolution({
      scope: ctx.scope,
      db: ctx.db,
      disputeId,
      action,
      actor: 'analyst',
      duplicateWindowMinutes: ctx.duplicateWindowMinutes,
      now,
      extraStatements: extra,
    });
  } catch (error) {
    if (error instanceof ExecutionError) {
      throw new HttpError(409, 'execution_failed', error.message, { code: error.code });
    }
    throw error;
  }
  await recordOnLedger(ctx, record);
}

export async function approve(ctx: ActionContext, id: string, body: { message?: string }) {
  const dispute = await loadOrThrow(ctx, id);
  if (FINAL.includes(dispute.status)) return currentView(ctx, id);
  if (!REVIEWABLE.includes(dispute.status)) throw invalidState(dispute.status);

  const investigation = await getLatestInvestigation(ctx.db, ctx.scope, id);
  if (!investigation || investigation.status !== 'completed' || !investigation.outcome) {
    throw new HttpError(
      409,
      'no_recommendation',
      'There is no finished recommendation to approve.',
    );
  }

  let action: ResolutionAction;
  if (investigation.outcome === 'reject') action = 'none';
  else if (
    investigation.recommendedAction === 'reverse_debit' ||
    investigation.recommendedAction === 'refund_duplicate'
  ) {
    action = investigation.recommendedAction;
  } else {
    throw new HttpError(
      409,
      'no_action',
      'The agent did not recommend an action to apply. Override or escalate instead.',
    );
  }

  await resolveWith(ctx, id, action, actionRow(ctx, id, 'approve'), body.message);
  return view(ctx, id);
}

export async function override(
  ctx: ActionContext,
  id: string,
  body: { action: ResolutionAction; reason: string; message?: string },
) {
  const dispute = await loadOrThrow(ctx, id);
  if (FINAL.includes(dispute.status)) return currentView(ctx, id);
  if (!REVIEWABLE.includes(dispute.status)) throw invalidState(dispute.status);

  await resolveWith(
    ctx,
    id,
    body.action,
    actionRow(ctx, id, 'override', { overrideAction: body.action, reason: body.reason }),
    body.message,
  );
  return view(ctx, id);
}

export async function escalate(ctx: ActionContext, id: string, body: { reason: string }) {
  const dispute = await loadOrThrow(ctx, id);
  if (FINAL.includes(dispute.status) || dispute.status === 'escalated') return currentView(ctx, id);
  if (dispute.status !== 'awaiting_review') throw invalidState(dispute.status);

  const now = (ctx.now ?? Date.now)();
  const record = actionRow(ctx, id, 'escalate', { reason: body.reason });
  await runAtomically(ctx.db, [
    actionInsert(ctx.db, ctx.scope, record),
    disputeStatusUpdate(ctx.db, ctx.scope, id, 'escalated', now),
  ]);
  await recordOnLedger(ctx, record);
  return view(ctx, id);
}

export async function editMessage(ctx: ActionContext, id: string, body: { message: string }) {
  const dispute = await loadOrThrow(ctx, id);
  if (!REVIEWABLE.includes(dispute.status)) throw invalidState(dispute.status);

  const investigation = await getLatestInvestigation(ctx.db, ctx.scope, id);
  if (!investigation) {
    throw new HttpError(409, 'no_recommendation', 'There is no draft message to edit yet.');
  }
  const record = actionRow(ctx, id, 'edit_message');
  await runAtomically(ctx.db, [
    actionInsert(ctx.db, ctx.scope, record),
    customerMessageUpdate(ctx.db, ctx.scope, investigation.id, body.message),
  ]);
  await recordOnLedger(ctx, record);
  return view(ctx, id);
}

export async function retry(ctx: ActionContext, id: string) {
  const dispute = await loadOrThrow(ctx, id);
  if (dispute.status === 'queued' || dispute.status === 'investigating') {
    return currentView(ctx, id);
  }
  if (dispute.status !== 'failed') throw invalidState(dispute.status);

  const now = (ctx.now ?? Date.now)();
  const record = actionRow(ctx, id, 'retry');
  await runAtomically(ctx.db, [
    actionInsert(ctx.db, ctx.scope, record),
    disputeStatusUpdate(ctx.db, ctx.scope, id, 'queued', now),
  ]);
  await recordOnLedger(ctx, record);
  try {
    await ctx.enqueue(id);
  } catch {
    console.error(JSON.stringify({ level: 'error', msg: 'enqueue_failed', dispute_id: id }));
    await updateDispute(ctx.db, ctx.scope, id, { status: 'failed' }, (ctx.now ?? Date.now)());
  }
  return view(ctx, id);
}
