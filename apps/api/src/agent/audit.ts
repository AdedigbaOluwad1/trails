import { ID_PREFIXES, type AgentStepKind } from '@trails/shared';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { newId } from '../db/ids';
import { getLastStep, insertStep, listSteps, type AgentStepRow } from '../db/repos/steps';

export const GENESIS_HASH = '0'.repeat(64);
export const MAX_STORED_BYTES = 4096;
const MAX_APPEND_ATTEMPTS = 8;
const PREVIEW_CHARS = 2000;

const encoder = new TextEncoder();

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value)) ?? 'null';
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sortKeys(item) ?? null);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const next = sortKeys(record[key]);
      if (next !== undefined) sorted[key] = next;
    }
    return sorted;
  }
  return value;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface HashInput {
  prevHash: string;
  seq: number;
  kind: string;
  toolName: string | null;
  input: unknown;
  output: unknown;
}

export function computeStepHash(step: HashInput): Promise<string> {
  return sha256Hex(
    [
      step.prevHash,
      step.seq,
      step.kind,
      step.toolName ?? '',
      canonicalJson(step.input),
      canonicalJson(step.output),
    ].join('|'),
  );
}

export function limitForStorage(value: unknown): unknown {
  const canonical = canonicalJson(value);
  const bytes = encoder.encode(canonical).length;
  if (bytes <= MAX_STORED_BYTES) return value;
  const ok = (value as { ok?: unknown } | null)?.ok;
  return {
    ...(typeof ok === 'boolean' ? { ok } : {}),
    truncated: true,
    original_bytes: bytes,
    preview: canonical.slice(0, PREVIEW_CHARS),
  };
}

function isUniqueViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message = current instanceof Error ? current.message : String(current);
    if (/UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(message)) return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

export interface AppendStepInput {
  investigationId: string;
  kind: AgentStepKind;
  toolName?: string | null;
  input: unknown;
  output: unknown;
  latencyMs?: number;
  now?: number;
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

export function appendStep(db: Db, scope: Scope, step: AppendStepInput): Promise<AgentStepRow> {
  return serialise(`${scope.workspaceId}:${step.investigationId}`, () =>
    appendStepNow(db, scope, step),
  );
}

async function appendStepNow(db: Db, scope: Scope, step: AppendStepInput): Promise<AgentStepRow> {
  const input = limitForStorage(step.input);
  const output = limitForStorage(step.output);
  const toolName = step.toolName ?? null;
  const createdAt = step.now ?? Date.now();

  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
    const last = await getLastStep(db, scope, step.investigationId);
    const seq = (last?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_HASH;
    const hash = await computeStepHash({ prevHash, seq, kind: step.kind, toolName, input, output });

    const row: AgentStepRow = {
      id: newId(ID_PREFIXES.step, createdAt),
      workspaceId: scope.workspaceId,
      investigationId: step.investigationId,
      seq,
      kind: step.kind,
      toolName,
      inputJson: canonicalJson(input),
      outputJson: canonicalJson(output),
      latencyMs: Math.max(0, Math.round(step.latencyMs ?? 0)),
      prevHash,
      hash,
      createdAt,
    };
    try {
      await insertStep(db, scope, row);
      return row;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error('Could not append audit step after repeated conflicts');
}

export interface ChainVerification {
  valid: boolean;
  checked: number;
  broken_at_seq?: number;
}

function parseStored(json: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(json) };
  } catch {
    return { ok: false };
  }
}

export async function verifyChain(
  db: Db,
  scope: Scope,
  investigationId: string,
): Promise<ChainVerification> {
  const steps = await listSteps(db, scope, investigationId);
  let expectedPrev = GENESIS_HASH;

  for (const [index, step] of steps.entries()) {
    const checked = index + 1;
    const broken = { valid: false, checked, broken_at_seq: step.seq } as const;

    if (step.seq !== index + 1) return { valid: false, checked, broken_at_seq: index + 1 };
    if (step.prevHash !== expectedPrev) return broken;

    const input = parseStored(step.inputJson);
    const output = parseStored(step.outputJson);
    if (!input.ok || !output.ok) return broken;

    const hash = await computeStepHash({
      prevHash: step.prevHash,
      seq: step.seq,
      kind: step.kind,
      toolName: step.toolName,
      input: input.value,
      output: output.value,
    });
    if (hash !== step.hash) return broken;
    expectedPrev = step.hash;
  }
  return { valid: true, checked: steps.length };
}
