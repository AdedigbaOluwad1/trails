import type { z } from '@hono/zod-openapi';
import { BASE_CURRENCY, type CaseQueue, type CaseState, type Currency } from '@trails/shared';
import { inspectEvidence } from '../agent/evidence';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import {
  actionsWithEvents,
  getCaseById,
  getCaseWithType,
  latestInvestigationsForCases,
  listCases,
  updateCase,
  type CaseListRow,
} from '../db/repos/cases';
import { getCaseTypeVersionById } from '../db/repos/caseTypes';
import { listCaseEntries } from '../db/repos/ledger';
import { listSteps } from '../db/repos/steps';
import { HttpError } from '../errors';
import type { PERMISSION_NAMES } from '../schemas/access';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { maskText } from '../gateway/mask';
import { draftReply, supportStatus } from './supportCopy';

type InvestigationRow =
  Awaited<ReturnType<typeof latestInvestigationsForCases>> extends Map<string, infer Row>
    ? Row
    : never;

type CaseAction = Awaited<ReturnType<typeof actionsWithEvents>>[number];

export interface CaseListQuery {
  state?: CaseState[];
  case_type?: string;
  q?: string;
  due_before?: number;
  queue?: CaseQueue;
  page: number;
  page_size: number;
}

function parseJson<T>(json: string | null, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

function decisionFlags(investigation: InvestigationRow) {
  const flags: string[] = [];
  if (investigation.fraudSuspected) flags.push('fraud_suspected');
  if (investigation.riskLevel === 'medium' || investigation.riskLevel === 'high') {
    flags.push(`risk_${investigation.riskLevel}`);
  }
  return flags;
}

export function currentState(item: CaseAction) {
  return item.events[item.events.length - 1]?.state ?? 'proposed';
}

export async function listCaseItems(
  db: Db,
  scope: Scope,
  query: CaseListQuery,
  permissions: readonly CaseViewerPermission[],
) {
  const sensitiveVisible = canViewSensitive(permissions);
  if (query.queue && !sensitiveVisible) {
    return { items: [], total: 0, page: query.page, pageSize: query.page_size };
  }
  const page = await listCases(db, scope, {
    queue: query.queue,
    states: query.state,
    caseType: query.case_type,
    search: query.q,
    dueBefore: query.due_before,
    page: query.page,
    pageSize: query.page_size,
  });
  const ids = page.items.map((item) => item.row.id);
  const [investigations, actions] = await Promise.all([
    latestInvestigationsForCases(db, scope, ids),
    actionsWithEvents(db, scope, ids),
  ]);
  const pending = new Set(
    actions
      .filter((item) => currentState(item) === 'awaiting_approval')
      .map((i) => i.action.caseId),
  );
  return {
    items: page.items.map(({ row, caseTypeKey, caseTypeName }) => {
      const investigation = investigations.get(row.id);
      const hidden = row.sensitive && !sensitiveVisible;
      return {
        id: row.id,
        case_type: caseTypeKey,
        case_type_name: caseTypeName,
        external_ref: row.externalRef,
        state: row.state,
        amount_minor: row.amountMinor,
        currency: row.currency,
        outcome: hidden ? null : (investigation?.outcomeKey ?? null),
        confidence: hidden ? null : (investigation?.confidence ?? null),
        disposition: hidden ? null : (investigation?.policyDisposition ?? null),
        pending_action: hidden ? false : pending.has(row.id),
        queue: hidden ? null : row.queue,
        due_at: row.dueAt,
        created_at: row.createdAt,
      };
    }),
    total: page.total,
    page: query.page,
    pageSize: query.page_size,
  };
}

async function investigationSummary(db: Db, scope: Scope, investigation: InvestigationRow) {
  const steps = await listSteps(db, scope, investigation.id);
  const stored = parseJson<
    { tool_call_id: string; claim: string; path?: string; quote?: string }[]
  >(investigation.evidenceJson, []);
  const stepRefs = new Map<string, string>();
  let toolIndex = 0;
  for (const step of steps) if (step.kind === 'tool') stepRefs.set(step.id, `S${++toolIndex}`);
  const evidence = stored.map((entry) => {
    const inspected = inspectEvidence(entry, steps);
    return {
      step_id: stepRefs.get(entry.tool_call_id) ?? entry.tool_call_id,
      path: entry.path ?? '',
      quote: entry.quote,
      supports: entry.claim,
      verified: inspected.verified,
      problem: inspected.problem,
      value: inspected.value,
    };
  });
  const decided = investigation.outcomeKey !== null && investigation.confidence !== null;
  return {
    id: investigation.id,
    attempt: investigation.attempt,
    status: investigation.status,
    profile: investigation.profile,
    model: investigation.model,
    case_type_version_id: investigation.caseTypeVersionId,
    tool_versions: parseJson<Record<string, string>>(investigation.pinnedToolVersionsJson, {}),
    decision: decided
      ? {
          outcome: investigation.outcomeKey as string,
          confidence: investigation.confidence as number,
          summary: investigation.reasoning ?? '',
          evidence: evidence.map(({ step_id, path, quote, supports }) => ({
            step_id,
            path,
            quote,
            supports,
          })),
          flags: decisionFlags(investigation),
          message_to_requester: investigation.customerMessage ?? undefined,
        }
      : null,
    disposition: investigation.policyDisposition,
    disposition_reasons: parseJson<string[]>(investigation.policyReasonsJson, []),
    evidence,
    evidence_valid: investigation.evidenceValid,
    steps_count: investigation.stepsCount,
    tokens_in: investigation.tokensIn,
    tokens_out: investigation.tokensOut,
    error: investigation.error,
    started_at: investigation.startedAt,
    finished_at: investigation.finishedAt,
  };
}

export interface InquiryInfo {
  party: string;
  question: string;
  answers: string[];
}

export function inquiriesOf(
  actions: readonly z.infer<typeof caseTypeDefinitionSchema>['actions'][number][],
) {
  return new Map(
    actions.flatMap((action) =>
      action.kind === 'internal' && action.inquiry
        ? [
            [
              action.key,
              {
                party: action.inquiry.party,
                question: action.inquiry.question,
                answers: action.inquiry.answers,
              },
            ] as const,
          ]
        : [],
    ),
  );
}

export function presentAction(
  item: CaseAction,
  kind: 'external' | 'internal',
  summary: string,
  caseRef: string | null = null,
  currency: Currency = BASE_CURRENCY,
  inquiry: InquiryInfo | null = null,
) {
  return {
    inquiry,
    id: item.action.id,
    case_id: item.action.caseId,
    case_ref: caseRef,
    investigation_id: item.action.investigationId,
    action_key: item.action.actionKey,
    kind,
    outcome: item.action.outcome,
    state: currentState(item),
    shadow: false,
    amount_minor: item.action.amountMinor,
    currency,
    requires_approval: item.action.requiresApproval,
    payload: parseJson<Record<string, unknown>>(item.action.paramsJson, {}),
    payload_hash: item.action.payloadHash,
    evidence_summary: summary,
    events: item.events.map((event) => ({
      id: event.id,
      seq: event.seq,
      state: event.state,
      actor: event.actor,
      reason: event.reason,
      payload_hash: event.payloadHash,
      ledger_entry_id: event.ledgerEntryId,
      created_at: event.createdAt,
    })),
    created_at: item.action.createdAt,
    updated_at: item.events[item.events.length - 1]?.createdAt ?? item.action.createdAt,
  };
}

export type CaseViewerPermission = (typeof PERMISSION_NAMES)[number];

function notesFrom(entries: Awaited<ReturnType<typeof listCaseEntries>>) {
  return entries
    .filter((entry) => entry.kind === 'analyst_action')
    .flatMap((entry) => {
      const input = parseJson<{ action?: string; actor?: string; note?: string }>(
        entry.inputJson,
        {},
      );
      return input.action === 'note' && typeof input.note === 'string'
        ? [
            {
              id: entry.id,
              author: input.actor ?? 'unknown',
              note: input.note,
              created_at: entry.createdAt,
            },
          ]
        : [];
    })
    .reverse();
}

export function canViewSensitive(permissions: readonly CaseViewerPermission[]) {
  return permissions.includes('cases.view_sensitive');
}

export async function assertCaseContentVisible(
  db: Db,
  scope: Scope,
  caseId: string,
  permissions: readonly CaseViewerPermission[],
) {
  const row = await getCaseById(db, scope, caseId);
  if (row?.sensitive && !canViewSensitive(permissions)) {
    throw new HttpError(404, 'not_found', 'That case does not exist.');
  }
}

export async function getCaseView(
  db: Db,
  scope: Scope,
  id: string,
  permissions: readonly CaseViewerPermission[],
) {
  const found: CaseListRow | undefined = await getCaseWithType(db, scope, id);
  if (!found) throw new HttpError(404, 'not_found', 'That case does not exist.');
  const { row, caseTypeName, caseTypeKey } = found;
  const latest = (await latestInvestigationsForCases(db, scope, [row.id])).get(row.id);

  const hidden = row.sensitive && !canViewSensitive(permissions);
  if (!permissions.includes('cases.view_content') || hidden) {
    const sensitive = row.sensitive;
    return {
      view: 'support' as const,
      id: row.id,
      case_type_name: caseTypeName,
      external_ref: row.externalRef,
      state: row.state,
      ...supportStatus(row.state, sensitive),
      reply_draft: draftReply({
        state: row.state,
        sensitive,
        reference: row.externalRef ?? row.id,
        caseTypeName,
        dueAt: row.dueAt,
        now: Date.now(),
      }),
      notes: sensitive ? [] : notesFrom(await listCaseEntries(db, scope, row.id)),
      due_at: row.dueAt,
      created_at: row.createdAt,
      resolved_at: row.resolvedAt,
    };
  }

  const version = await getCaseTypeVersionById(db, scope, row.caseTypeVersionId);
  const definition = version
    ? caseTypeDefinitionSchema.safeParse(parseJson<unknown>(version.definitionJson, null))
    : null;
  const kinds = new Map(
    (definition?.success ? definition.data.actions : []).map((action) => [action.key, action.kind]),
  );
  const inquiries = inquiriesOf(definition?.success ? definition.data.actions : []);
  const sensitive = new Set(
    (definition?.success ? definition.data.intake.fields : [])
      .filter((field) => field.sensitive)
      .map((field) => field.key),
  );
  const [investigation, actions, entries] = await Promise.all([
    latest ? investigationSummary(db, scope, latest) : Promise.resolve(null),
    actionsWithEvents(db, scope, [row.id]),
    listCaseEntries(db, scope, row.id),
  ]);
  return {
    view: 'full' as const,
    id: row.id,
    case_type: caseTypeKey,
    case_type_name: caseTypeName,
    case_type_version_id: row.caseTypeVersionId,
    case_type_version: version?.version ?? null,
    external_ref: row.externalRef,
    state: row.state,
    sensitive: row.sensitive,
    queue: row.queue,
    intake: Object.fromEntries(
      Object.entries(parseJson<Record<string, unknown>>(row.intakeJson, {})).map(([key, value]) => [
        key,
        sensitive.has(key) && (typeof value === 'string' || typeof value === 'number')
          ? maskText(String(value))
          : value,
      ]),
    ),
    masked_fields: [...sensitive],
    outcomes: (definition?.success ? definition.data.outcomes : []).map((o) => ({
      key: o.key,
      label: o.label,
    })),
    notes: notesFrom(entries),
    amount_minor: row.amountMinor,
    currency: row.currency,
    resolved_by: row.resolvedBy,
    resolved_at: row.resolvedAt,
    due_at: row.dueAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    investigation,
    actions: actions.map((item) =>
      presentAction(
        item,
        kinds.get(item.action.actionKey) ?? 'internal',
        latest?.reasoning ?? '',
        row.externalRef,
        row.currency,
        inquiries.get(item.action.actionKey) ?? null,
      ),
    ),
    message_to_requester: latest?.customerMessage ?? null,
    ledger_entry_count: entries.length,
  };
}

export interface RetryDeps {
  db: Db;
  scope: Scope;
  now?: () => number;
  enqueue: (caseId: string) => Promise<void>;
}

export async function retryCase(
  deps: RetryDeps,
  id: string,
  permissions: readonly CaseViewerPermission[],
) {
  const { db, scope } = deps;
  const now = deps.now ?? Date.now;
  const row = await getCaseById(db, scope, id);
  if (!row) throw new HttpError(404, 'not_found', 'That case does not exist.');
  if (row.state === 'investigating') return getCaseView(db, scope, id, permissions);
  if (row.state === 'queued') {
    try {
      await deps.enqueue(id);
    } catch {
      console.error(JSON.stringify({ level: 'error', msg: 'enqueue_case_failed', case_id: id }));
    }
    return getCaseView(db, scope, id, permissions);
  }
  if (row.state !== 'failed') {
    throw new HttpError(409, 'invalid_state', `A ${row.state} case cannot be retried.`);
  }
  await updateCase(db, scope, id, { state: 'queued' }, now());
  try {
    await deps.enqueue(id);
  } catch {
    console.error(JSON.stringify({ level: 'error', msg: 'enqueue_case_failed', case_id: id }));
    await updateCase(db, scope, id, { state: 'failed' }, now());
  }
  return getCaseView(db, scope, id, permissions);
}
