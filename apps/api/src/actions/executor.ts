import { BASE_CURRENCY, ID_PREFIXES, type Currency, type PolicyDisposition } from '@trails/shared';
import type { CaseTypeDefinitionData } from '../agent/composer';
import { resolveCaseTools } from '../agent/gatewayRuntime';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import {
  approvedTotalsSince,
  getCaseAction,
  getCaseActionByKey,
  getWebhookEndpointByName,
  insertCaseAction,
  listActionEvents,
  listEventsForActions,
  listWorkspaceActions,
  type CaseActionRow,
} from '../db/repos/caseActions';
import { getCaseById, updateCase, type CaseRow } from '../db/repos/cases';
import { getCaseTypeVersionById } from '../db/repos/caseTypes';
import { workspaces } from '../db/schema';
import { eq } from 'drizzle-orm';
import { HttpError } from '../errors';
import { callTool } from '../gateway/run';
import { readPath } from '../gateway/shape';
import { toBaseMinor, type FxRateTable } from '../rules/fx';
import { canonicalJson, sha256Hex } from '../ledger/canonical';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { deriveWorkspaceKey, openSecret, secretContext } from '../security/secrets';
import { bindActionParams, BindingError } from './binding';
import { deliverSigned } from './delivery';
import { emitEvent } from '../services/webhookEvents';
import { evaluateSafety } from './safety';
import { stateOf, transitionAction } from './transitions';

export interface ExecutorDeps {
  db: Db;
  scope: Scope;
  masterKey?: string;
  fetch?: typeof fetch;
  now?: () => number;
  maxAttempts?: number;
}

export interface ProposeInput {
  caseId: string;
  investigationId: string | null;
  outcome: string;
  definition: CaseTypeDefinitionData;
  facts: Record<string, unknown>;
  steps: { toolName: string | null; kind: string; outputJson: string }[];
  disposition: PolicyDisposition;
  evidenceValid: boolean;
  requiredToolRed: boolean;
  amountMinor: number | null;
  currency?: Currency;
  fxRates?: FxRateTable;
}

const MS_PER_DAY = 86_400_000;
const AGENT = 'agent';

type ActionDefinition = CaseTypeDefinitionData['actions'][number];

function toolOutputs(steps: ProposeInput['steps']) {
  const outputs = new Map<string, unknown>();
  for (const step of steps) {
    if (step.kind !== 'tool' || !step.toolName) continue;
    try {
      const stored = JSON.parse(step.outputJson) as {
        ok?: unknown;
        output?: unknown;
        data?: unknown;
      };
      if (stored.ok === true) outputs.set(step.toolName, stored.output ?? stored.data);
    } catch {
      continue;
    }
  }
  return outputs;
}

async function loadDefinition(deps: ExecutorDeps, row: CaseRow): Promise<CaseTypeDefinitionData> {
  const version = await getCaseTypeVersionById(deps.db, deps.scope, row.caseTypeVersionId);
  if (!version) throw new HttpError(409, 'invalid_state', 'The case type version is missing.');
  return caseTypeDefinitionSchema.parse(JSON.parse(version.definitionJson));
}

async function loadWorkspace(deps: ExecutorDeps) {
  const rows = await deps.db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, deps.scope.workspaceId))
    .limit(1);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'That workspace does not exist.');
  return rows[0];
}

export async function proposeActions(deps: ExecutorDeps, input: ProposeInput) {
  const now = deps.now ?? Date.now;
  const workspace = await loadWorkspace(deps);
  const created: CaseActionRow[] = [];
  const candidates = input.definition.actions.filter((a) => a.on_outcome === input.outcome);
  const currency = input.currency ?? BASE_CURRENCY;
  const fxRates = input.fxRates ?? {};
  const amountBaseMinor =
    input.amountMinor === null ? null : toBaseMinor(input.amountMinor, currency, fxRates);

  for (const definition of candidates) {
    if (await getCaseActionByKey(deps.db, deps.scope, input.caseId, definition.key)) continue;
    const id = newId(ID_PREFIXES.action, now());
    let params: Record<string, string | number | boolean> = {};
    const bindings =
      definition.kind === 'external' ? definition.params : definition.inquiry?.params;
    if (bindings) {
      try {
        params = bindActionParams(bindings, {
          actionId: id,
          facts: { ...input.facts, amount_minor: input.amountMinor ?? input.facts.amount_minor },
          toolOutputs: toolOutputs(input.steps),
        });
      } catch (error) {
        if (error instanceof BindingError) continue;
        throw error;
      }
    }
    if (definition.kind === 'internal' && definition.inquiry) {
      params = {
        ...params,
        follow_up_by: now() + definition.inquiry.follow_up_hours * 3_600_000,
      };
    }
    const payloadHash = await sha256Hex(
      canonicalJson({
        action_key: definition.key,
        kind: definition.kind,
        outcome: input.outcome,
        params,
      }),
    );
    const requiresApproval = definition.requires_approval;
    const row: CaseActionRow = {
      id,
      workspaceId: deps.scope.workspaceId,
      caseId: input.caseId,
      investigationId: input.investigationId,
      actionKey: definition.key,
      outcome: input.outcome,
      paramsJson: canonicalJson(params),
      payloadHash,
      amountMinor: input.amountMinor,
      requiresApproval,
      createdAt: now(),
    };
    try {
      await insertCaseAction(deps.db, deps.scope, row);
    } catch (error) {
      if (isUniqueViolation(error)) continue;
      throw error;
    }
    created.push(row);
    await transitionAction(deps, row, 'proposed', AGENT);

    const isInquiry = definition.kind === 'internal' && definition.operation === 'inquiry';
    const verdict = isInquiry
      ? workspace.status === 'active'
        ? { mode: 'approval' as const, reasons: ['inquiry_needs_a_person'] }
        : { mode: 'blocked' as const, reasons: ['workspace_suspended'] }
      : evaluateSafety({
          workspace,
          disposition: input.disposition,
          evidenceValid: input.evidenceValid,
          requiredToolRed: input.requiredToolRed,
          requiresApproval,
          amountMinor: input.amountMinor,
          amountBaseMinor,
          maxAmountMinor:
            definition.kind === 'external' ? (definition.max_amount_minor ?? null) : null,
          usedToday: await approvedTotalsSince(
            deps.db,
            deps.scope,
            now() - MS_PER_DAY,
            (amount, code) => toBaseMinor(amount, code, fxRates),
          ),
        });
    const reason = verdict.reasons.join(',') || undefined;
    if (verdict.mode === 'blocked') {
      await transitionAction(deps, row, 'rejected', AGENT, { reason });
    } else if (verdict.mode === 'shadow') {
      await transitionAction(deps, row, 'shadow', AGENT, { reason });
    } else if (verdict.mode === 'approval') {
      await transitionAction(deps, row, 'awaiting_approval', AGENT, { reason });
    } else {
      await transitionAction(deps, row, 'approved', AGENT);
      await execute(deps, row);
    }
  }
  await settleCase(deps, input.caseId);
  return created;
}

async function definitionOf(deps: ExecutorDeps, action: CaseActionRow) {
  const row = await getCaseById(deps.db, deps.scope, action.caseId);
  if (!row) throw new HttpError(404, 'not_found', 'That case does not exist.');
  const definition = (await loadDefinition(deps, row)).actions.find(
    (a) => a.key === action.actionKey,
  );
  if (!definition) throw new HttpError(409, 'invalid_state', 'The action is no longer defined.');
  return { row, definition };
}

export async function approveAction(deps: ExecutorDeps, id: string, actor: string, note?: string) {
  const action = await requireAction(deps, id);
  const state = stateOf(await listActionEvents(deps.db, deps.scope, id));
  if (state !== 'awaiting_approval') {
    throw new HttpError(409, 'invalid_state', `An action in ${state} cannot be approved.`);
  }
  const { definition } = await definitionOf(deps, action);
  if (definition.kind === 'external' && (await loadWorkspace(deps)).killSwitch) {
    throw new HttpError(
      409,
      'kill_switch',
      'The kill switch is on, so outgoing actions are held. Turn it off to send this one.',
    );
  }
  await transitionAction(deps, action, 'approved', actor, { reason: note });
  await execute(deps, action);
  await settleCase(deps, action.caseId);
  return requireAction(deps, id);
}

export async function rejectAction(deps: ExecutorDeps, id: string, actor: string, reason: string) {
  const action = await requireAction(deps, id);
  const state = stateOf(await listActionEvents(deps.db, deps.scope, id));
  if (state !== 'awaiting_approval') {
    throw new HttpError(409, 'invalid_state', `An action in ${state} cannot be rejected.`);
  }
  await transitionAction(deps, action, 'rejected', actor, { reason });
  await settleCase(deps, action.caseId);
  return requireAction(deps, id);
}

async function requireAction(deps: ExecutorDeps, id: string) {
  const action = await getCaseAction(deps.db, deps.scope, id);
  if (!action) throw new HttpError(404, 'not_found', 'That action does not exist.');
  return action;
}

async function execute(deps: ExecutorDeps, action: CaseActionRow) {
  const { row, definition } = await definitionOf(deps, action);
  if (definition.kind === 'internal') {
    await runInternal(deps, action, row, definition);
    return;
  }
  await deliver(deps, action, row, definition);
}

async function runInternal(
  deps: ExecutorDeps,
  action: CaseActionRow,
  row: CaseRow,
  definition: Extract<ActionDefinition, { kind: 'internal' }>,
) {
  const now = (deps.now ?? Date.now)();
  const events = await listActionEvents(deps.db, deps.scope, action.id);
  const approver = events.find((e) => e.state === 'approved')?.actor ?? AGENT;
  const resolver = approver === AGENT ? ('agent' as const) : ('analyst' as const);
  if (definition.operation === 'inquiry') {
    await transitionAction(deps, action, 'sent', approver, { reason: 'inquiry_open' });
    return;
  }
  if (definition.operation === 'escalate') {
    await updateCase(deps.db, deps.scope, row.id, { state: 'escalated' }, now);
    await emitEvent(deps, { type: 'case.escalated', caseId: row.id, data: { reason: 'action' } });
  } else if (definition.operation === 'reject') {
    await updateCase(
      deps.db,
      deps.scope,
      row.id,
      { state: 'rejected', resolvedBy: resolver, resolvedAt: now },
      now,
    );
  } else if (definition.operation === 'close') {
    await updateCase(
      deps.db,
      deps.scope,
      row.id,
      { state: 'resolved', resolvedBy: resolver, resolvedAt: now },
      now,
    );
  }
  await transitionAction(deps, action, 'confirmed', approver, { reason: definition.operation });
}

async function endpointSecret(
  deps: ExecutorDeps,
  endpoint: { id: string; secretCiphertext: string; secretIv: string },
) {
  const key = await deriveWorkspaceKey(deps.masterKey, deps.scope.workspaceId);
  return openSecret(
    key,
    { ciphertext: endpoint.secretCiphertext, iv: endpoint.secretIv },
    secretContext(deps.scope.workspaceId, endpoint.id),
  );
}

async function deliver(
  deps: ExecutorDeps,
  action: CaseActionRow,
  row: CaseRow,
  definition: Extract<ActionDefinition, { kind: 'external' }>,
) {
  const events = await listActionEvents(deps.db, deps.scope, action.id);
  const approver = events.find((e) => e.state === 'approved')?.actor ?? AGENT;
  const endpoint = await getWebhookEndpointByName(
    deps.db,
    deps.scope,
    definition.delivery.endpoint,
  );
  let secret: string | null = null;
  if (endpoint && endpoint.status === 'active') {
    try {
      secret = await endpointSecret(deps, endpoint);
    } catch {
      secret = null;
    }
  }
  if (!endpoint || secret === null) {
    await transitionAction(deps, action, 'failed', approver, { reason: 'endpoint_unavailable' });
    await transitionAction(deps, action, 'failed_final', approver, {
      reason: 'endpoint_unavailable',
    });
    return;
  }

  const attempts = deps.maxAttempts ?? 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const result = await deliverSigned({
      url: endpoint.url,
      secret,
      eventId: action.id,
      eventType: 'action.approved',
      fetch: deps.fetch ?? fetch,
      body: {
        action_id: action.id,
        action_key: action.actionKey,
        case_id: row.id,
        outcome: action.outcome,
        params: JSON.parse(action.paramsJson) as unknown,
        payload_hash: action.payloadHash,
      },
    });
    if (result.ok) {
      await transitionAction(deps, action, 'sent', approver, {
        detail: { attempt, status: result.status },
      });
      await confirm(deps, action, row, definition, approver);
      return;
    }
    await transitionAction(deps, action, 'failed', approver, {
      reason: result.error ?? 'delivery_failed',
      detail: { attempt, status: result.status },
    });
    if (attempt === attempts) {
      await transitionAction(deps, action, 'failed_final', approver, {
        reason: 'retries_exhausted',
      });
      return;
    }
    await transitionAction(deps, action, 'retrying', approver, {
      detail: { attempt: attempt + 1 },
    });
  }
}

async function confirmedByRead(
  deps: ExecutorDeps,
  row: CaseRow,
  definition: Extract<ActionDefinition, { kind: 'external' }>,
) {
  if (!definition.confirm_with) return true;
  const { resolved } = await resolveCaseTools(deps.db, deps.scope, [definition.confirm_with.tool]);
  const target = resolved[0];
  if (!target) return false;
  const record = await callTool(
    { db: deps.db, scope: deps.scope, masterKey: deps.masterKey, fetch: deps.fetch, now: deps.now },
    {
      tool: target.tool,
      version: target.version,
      connection: target.connection,
      modelArguments: {},
      facts: {
        ...(JSON.parse(row.intakeJson) as Record<string, unknown>),
        amount_minor: row.amountMinor,
      },
    },
  );
  if (!record.ok || record.output === null) return false;
  const output = record.output as Record<string, unknown>;
  const path = definition.confirm_with.expect.path;
  const value = Object.prototype.hasOwnProperty.call(output, path)
    ? output[path]
    : readPath(output, path);
  return value === definition.confirm_with.expect.eq;
}

async function confirm(
  deps: ExecutorDeps,
  action: CaseActionRow,
  row: CaseRow,
  definition: Extract<ActionDefinition, { kind: 'external' }>,
  actor: string,
) {
  if (await confirmedByRead(deps, row, definition)) {
    await transitionAction(deps, action, 'confirmed', actor, { reason: 'confirmed_by_read' });
  }
}

export async function confirmAction(deps: ExecutorDeps, id: string) {
  const action = await requireAction(deps, id);
  const events = await listActionEvents(deps.db, deps.scope, id);
  if (stateOf(events) !== 'sent') return action;
  const { row, definition } = await definitionOf(deps, action);
  if (definition.kind !== 'external') return action;
  const approver = events.find((e) => e.state === 'approved')?.actor ?? AGENT;
  await confirm(deps, action, row, definition, approver);
  await settleCase(deps, action.caseId);
  return action;
}

export async function settleCase(deps: ExecutorDeps, caseId: string) {
  const row = await getCaseById(deps.db, deps.scope, caseId);
  if (!row || !['queued', 'investigating', 'awaiting_review'].includes(row.state)) return;
  const inquiries = new Set(
    (await loadDefinition(deps, row)).actions
      .filter((a) => a.kind === 'internal' && a.operation === 'inquiry')
      .map((a) => a.key),
  );
  const all = (await listWorkspaceActions(deps.db, deps.scope)).filter(
    (a) => a.caseId === caseId && !inquiries.has(a.actionKey),
  );
  if (all.length === 0) return;
  const events = await listEventsForActions(
    deps.db,
    deps.scope,
    all.map((a) => a.id),
  );
  const states = all.map((a) => stateOf(events.filter((e) => e.actionId === a.id)));
  const now = (deps.now ?? Date.now)();
  const done = states.every((s) => s === 'confirmed' || s === 'shadow');
  if (done && states.includes('confirmed')) {
    const approvers = events.filter((e) => e.state === 'approved').map((e) => e.actor);
    const resolver =
      approvers.length > 0 && approvers.every((a) => a === AGENT) ? 'agent' : 'analyst';
    await updateCase(
      deps.db,
      deps.scope,
      caseId,
      { state: 'resolved', resolvedBy: resolver, resolvedAt: now },
      now,
    );
    await emitEvent(deps, {
      type: 'case.resolved',
      caseId,
      data: { resolved_by: resolver },
    });
    return;
  }
  if (row.state !== 'awaiting_review') {
    await updateCase(deps.db, deps.scope, caseId, { state: 'awaiting_review' }, now);
  }
}

export interface InquiryAnswer {
  answer: string;
  note?: string;
}

export async function answerInquiry(
  deps: ExecutorDeps,
  id: string,
  actor: string,
  body: InquiryAnswer,
) {
  const action = await requireAction(deps, id);
  const { row, definition } = await definitionOf(deps, action);
  if (definition.kind !== 'internal' || !definition.inquiry) {
    throw new HttpError(409, 'not_an_inquiry', 'Only an inquiry can be answered.');
  }
  const state = stateOf(await listActionEvents(deps.db, deps.scope, id));
  if (state !== 'sent') {
    throw new HttpError(409, 'invalid_state', `An inquiry in ${state} cannot be answered.`);
  }
  if (!definition.inquiry.answers.includes(body.answer)) {
    throw new HttpError(400, 'validation_error', 'That is not one of the allowed answers.', {
      allowed: definition.inquiry.answers,
    });
  }
  await transitionAction(deps, action, 'confirmed', actor, {
    reason: `answer:${body.answer}${body.note ? ` ${body.note}` : ''}`,
  });
  const now = (deps.now ?? Date.now)();
  if (['awaiting_review', 'escalated'].includes(row.state)) {
    await updateCase(deps.db, deps.scope, row.id, { state: 'queued' }, now);
  }
  return requireAction(deps, id);
}

export async function inquiryAnswers(
  deps: Pick<ExecutorDeps, 'db' | 'scope'>,
  caseId: string,
  definition: CaseTypeDefinitionData,
): Promise<Record<string, string>> {
  const keys = new Set(
    definition.actions
      .filter((a) => a.kind === 'internal' && a.operation === 'inquiry')
      .map((a) => a.key),
  );
  if (keys.size === 0) return {};
  const mine = (await listWorkspaceActions(deps.db, deps.scope)).filter(
    (a) => a.caseId === caseId && keys.has(a.actionKey),
  );
  const answers: Record<string, string> = {};
  for (const action of mine) {
    const events = await listActionEvents(deps.db, deps.scope, action.id);
    const confirmed = events.find((e) => e.state === 'confirmed');
    const answer = confirmed?.reason?.match(/^answer:([a-z0-9_]+)/)?.[1];
    if (answer) answers[action.actionKey] = answer;
  }
  return answers;
}
