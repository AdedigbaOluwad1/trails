import type { AgentStepKind, LedgerKind } from '@trails/shared';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { listInvestigationEntries, type LedgerEntryRow } from './ledger';

export interface AgentStepRow {
  id: string;
  workspaceId: string;
  investigationId: string;
  seq: number;
  wsSeq: number;
  kind: AgentStepKind;
  toolName: string | null;
  toolVersionId: string | null;
  inputJson: string;
  outputJson: string;
  latencyMs: number;
  prevHash: string;
  hash: string;
  createdAt: number;
}

const STEP_KINDS: Partial<Record<LedgerKind, AgentStepKind>> = {
  system: 'system',
  model: 'model',
  tool_result: 'tool',
};

function toStep(entry: LedgerEntryRow, kind: AgentStepKind, seq: number): AgentStepRow {
  return {
    id: entry.id,
    workspaceId: entry.workspaceId,
    investigationId: entry.investigationId ?? '',
    seq,
    wsSeq: entry.wsSeq,
    kind,
    toolName: entry.tool,
    toolVersionId: entry.toolVersionId,
    inputJson: entry.inputJson,
    outputJson: entry.outputJson,
    latencyMs: entry.latencyMs,
    prevHash: entry.wsPrevHash,
    hash: entry.hash,
    createdAt: entry.createdAt,
  };
}

export async function listSteps(
  db: Db,
  scope: Scope,
  investigationId: string,
  afterSeq = 0,
): Promise<AgentStepRow[]> {
  const entries = await listInvestigationEntries(db, scope, investigationId);
  const steps: AgentStepRow[] = [];
  for (const entry of entries) {
    const kind = STEP_KINDS[entry.kind];
    if (kind) steps.push(toStep(entry, kind, steps.length + 1));
  }
  return steps.filter((step) => step.seq > afterSeq);
}

export async function getLastStep(db: Db, scope: Scope, investigationId: string) {
  const steps = await listSteps(db, scope, investigationId);
  return steps[steps.length - 1];
}
