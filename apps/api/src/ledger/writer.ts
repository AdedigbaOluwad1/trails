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
import { caseChannel } from '../live/protocol';
import { publishLive } from '../live/publish';
import { canonicalJson } from './canonical';
import { LedgerOrderError, chainEntry, type CaseHead, type WorkspaceHead } from './chain';
import { limitForStorage, toPlainJson } from './storage';

const PAYLOAD_AS_INPUT: ReadonlySet<LedgerKind> = new Set(['analyst_action', 'access']);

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

interface CachedHeads {
  workspace: WorkspaceHead | null;
  cases: Map<string, CaseHead | null>;
}

/**
 * The last heads this process wrote, per database handle and workspace. They save two reads
 * on every append. They are a hint only: the unique indexes still decide, and a clash (or
 * any other failure) drops the cache so the retry reads the real heads.
 */
const headCache = new WeakMap<object, Map<string, CachedHeads>>();

function cacheFor(db: Db): Map<string, CachedHeads> {
  let byWorkspace = headCache.get(db);
  if (!byWorkspace) {
    byWorkspace = new Map();
    headCache.set(db, byWorkspace);
  }
  return byWorkspace;
}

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
  const input = toPlainJson(
    facts.input ?? (PAYLOAD_AS_INPUT.has(facts.kind) ? facts.payload : undefined) ?? {},
  );
  const output = toPlainJson(facts.output ?? {});
  const payload = toPlainJson(facts.payload ?? {});
  const inputJson = canonicalJson(limitForStorage(input));
  const outputJson = canonicalJson(limitForStorage(output));
  const clock = options.now ?? Date.now;

  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
    const cache = cacheFor(db);
    let heads = cache.get(scope.workspaceId);
    if (!heads) {
      const headRow = await getWorkspaceHeadEntry(db, scope);
      heads = {
        workspace: headRow
          ? { wsSeq: headRow.wsSeq, hash: headRow.hash, createdAt: headRow.createdAt }
          : null,
        cases: new Map(),
      };
    }
    if (caseId !== null && !heads.cases.has(caseId)) {
      const caseRow = await getCaseHeadEntry(db, scope, caseId);
      heads.cases.set(
        caseId,
        caseRow && caseRow.seq !== null
          ? { seq: caseRow.seq, hash: caseRow.hash, createdAt: caseRow.createdAt }
          : null,
      );
    }
    const workspaceHead = heads.workspace;
    const caseHead = caseId === null ? null : (heads.cases.get(caseId) ?? null);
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
      heads.workspace = { wsSeq: row.wsSeq, hash: row.hash, createdAt: row.createdAt };
      if (caseId !== null && row.seq !== null) {
        heads.cases.set(caseId, { seq: row.seq, hash: row.hash, createdAt: row.createdAt });
      }
      cache.set(scope.workspaceId, heads);
      return row;
    } catch (error) {
      cache.delete(scope.workspaceId);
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
  return serialise(scope.workspaceId, () => appendNow(db, scope, facts, options)).then(
    async (row) => {
      if (facts.caseId) await publishLive(scope, [{ channel: caseChannel(facts.caseId) }]);
      return row;
    },
  );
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
