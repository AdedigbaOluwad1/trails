import { ID_PREFIXES, type AgentStepKind, type LedgerKind } from '@trails/shared';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import {
  getCaseHeadEntry,
  getWorkspaceHeadEntry,
  insertLedgerEntry,
  type LedgerEntryRow,
} from '../db/repos/ledger';
import type { Scope } from '../db/scope';
import { canonicalJson } from './canonical';
import { LedgerOrderError, chainEntry, type CaseHead, type WorkspaceHead } from './chain';
import { limitForStorage, toPlainJson } from './storage';

export const MAX_APPEND_ATTEMPTS = 16;
export const MAX_CLOCK_SKEW_MS = 5000;

export interface LedgerFacts {
  kind: LedgerKind;
  caseId?: string | null;
  investigationId?: string | null;
  tool?: string | null;
  toolVersionId?: string | null;
  input?: unknown;
  output?: unknown;
  payload?: unknown;
  latencyMs?: number;
}

export interface AppendOptions {
  now?: () => number;
}

export class LedgerAppendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerAppendError';
  }
}

const queues = new Map<string, Promise<unknown>>();

function serialise<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  const tail = next.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return next;
}

function entryTime(now: number, latest: number): number {
  if (now >= latest) return now;
  if (latest - now > MAX_CLOCK_SKEW_MS) {
    throw new LedgerOrderError(
      `Timestamp ${now} is more than ${MAX_CLOCK_SKEW_MS} ms earlier than the previous entry at ${latest}.`,
    );
  }
  return latest;
}

async function appendNow(
  db: Db,
  scope: Scope,
  facts: LedgerFacts,
  options: AppendOptions,
): Promise<LedgerEntryRow> {
  const caseId = facts.caseId ?? null;
  const input = toPlainJson(facts.input ?? {});
  const output = toPlainJson(facts.output ?? {});
  const payload = toPlainJson(facts.payload ?? {});
  const inputJson = canonicalJson(limitForStorage(input));
  const outputJson = canonicalJson(limitForStorage(output));
  const clock = options.now ?? Date.now;

  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
    const headRow = await getWorkspaceHeadEntry(db, scope);
    const caseRow = caseId === null ? undefined : await getCaseHeadEntry(db, scope, caseId);
    const workspaceHead: WorkspaceHead | null = headRow
      ? { wsSeq: headRow.wsSeq, hash: headRow.hash, createdAt: headRow.createdAt }
      : null;
    const caseHead: CaseHead | null =
      caseRow && caseRow.seq !== null
        ? { seq: caseRow.seq, hash: caseRow.hash, createdAt: caseRow.createdAt }
        : null;
    const latest = Math.max(workspaceHead?.createdAt ?? 0, caseHead?.createdAt ?? 0);
    const createdAt = entryTime(clock(), latest);
    const entry = await chainEntry({
      workspaceId: scope.workspaceId,
      facts: {
        caseId,
        investigationId: facts.investigationId ?? null,
        kind: facts.kind,
        tool: facts.tool ?? null,
        toolVersionId: facts.toolVersionId ?? null,
        input,
        output,
        payload,
      },
      caseHead,
      workspaceHead,
      now: createdAt,
    });
    const row: LedgerEntryRow = {
      id: newId(ID_PREFIXES.ledgerRecord, createdAt),
      workspaceId: scope.workspaceId,
      caseId: entry.caseId,
      investigationId: entry.investigationId,
      seq: entry.seq,
      wsSeq: entry.wsSeq,
      kind: entry.kind,
      tool: entry.tool,
      toolVersionId: entry.toolVersionId,
      inputJson,
      outputJson,
      inputHash: entry.inputHash,
      outputHash: entry.outputHash,
      payloadHash: entry.payloadHash,
      prevHash: entry.prevHash,
      wsPrevHash: entry.wsPrevHash,
      hash: entry.hash,
      encodingVersion: entry.encodingVersion,
      latencyMs: Math.max(0, Math.round(facts.latencyMs ?? 0)),
      createdAt: entry.createdAt,
    };
    try {
      await insertLedgerEntry(db, scope, row);
      return row;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new LedgerAppendError('Could not append a ledger entry after repeated conflicts.');
}

export function appendEntry(
  db: Db,
  scope: Scope,
  facts: LedgerFacts,
  options: AppendOptions = {},
): Promise<LedgerEntryRow> {
  return serialise(scope.workspaceId, () => appendNow(db, scope, facts, options));
}

export interface StepFacts {
  investigationId: string;
  caseId?: string | null;
  kind: AgentStepKind;
  toolName?: string | null;
  toolVersionId?: string | null;
  input: unknown;
  output: unknown;
  latencyMs?: number;
}

const STEP_LEDGER_KINDS: Record<AgentStepKind, LedgerKind> = {
  system: 'system',
  model: 'model',
  tool: 'tool_result',
};

export function appendStep(
  db: Db,
  scope: Scope,
  step: StepFacts,
  options: AppendOptions = {},
): Promise<LedgerEntryRow> {
  return appendEntry(
    db,
    scope,
    {
      kind: STEP_LEDGER_KINDS[step.kind],
      caseId: step.caseId ?? null,
      investigationId: step.investigationId,
      tool: step.toolName ?? null,
      toolVersionId: step.toolVersionId ?? null,
      input: step.input,
      output: step.output,
      latencyMs: step.latencyMs,
    },
    options,
  );
}
