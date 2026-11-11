import type { EvidenceEntry } from './decision';
import { readPath } from '../gateway/shape';

export interface EvidenceStep {
  id: string;
  seq: number;
  kind: string;
  outputJson: string;
}

export interface EvidenceCheck {
  valid: boolean;
  problems: string[];
  evidence: EvidenceEntry[];
}

export interface EvidenceOptions {
  requirePath?: boolean;
}

const SHORT_REF = /^\s*S(\d+)\s*$/i;

interface StoredOutput {
  ok?: unknown;
  truncated?: unknown;
  output?: unknown;
  data?: unknown;
}

function parseOutput(outputJson: string): StoredOutput | null {
  try {
    const parsed: unknown = JSON.parse(outputJson);
    return parsed !== null && typeof parsed === 'object' ? (parsed as StoredOutput) : null;
  } catch {
    return null;
  }
}

type Lookup = { found: true; value: unknown } | { found: false; reason: 'truncated' | 'missing' };

function lookupPath(stored: StoredOutput, path: string): Lookup {
  if (stored.truncated === true) return { found: false, reason: 'truncated' };
  const root = stored.output ?? stored.data;
  if (root === null || typeof root !== 'object') return { found: false, reason: 'missing' };
  if (Object.prototype.hasOwnProperty.call(root, path)) {
    return { found: true, value: (root as Record<string, unknown>)[path] };
  }
  const value = readPath(root, path);
  return value === undefined ? { found: false, reason: 'missing' } : { found: true, value };
}

function sameValue(value: unknown, quote: string): boolean {
  const wanted = quote.trim();
  if (typeof value === 'number') return Number(wanted) === value && wanted !== '';
  if (typeof value === 'string') return value.trim() === wanted;
  if (typeof value === 'boolean') return String(value) === wanted.toLowerCase();
  return value === null && wanted.toLowerCase() === 'null';
}

export function validateEvidence(
  decision: { evidence: EvidenceEntry[] },
  steps: EvidenceStep[],
  options: EvidenceOptions = {},
): EvidenceCheck {
  const problems: string[] = [];
  const byId = new Map(steps.map((step) => [step.id, step]));
  const toolSteps = steps.filter((step) => step.kind === 'tool').sort((a, b) => a.seq - b.seq);

  if (decision.evidence.length === 0) problems.push('No evidence was cited.');

  const evidence = decision.evidence.map((item, index) => {
    const label = `evidence[${index}]`;
    if (!item.claim.trim()) problems.push(`${label}: the claim is empty.`);

    const short = SHORT_REF.exec(item.tool_call_id);
    const step = short ? toolSteps[Number(short[1]) - 1] : byId.get(item.tool_call_id);
    if (!step) {
      problems.push(`${label}: ${item.tool_call_id} is not a step of this investigation.`);
      return item;
    }
    const resolved = { ...item, tool_call_id: step.id };
    if (step.kind !== 'tool') {
      problems.push(`${label}: ${item.tool_call_id} is not a tool call.`);
      return resolved;
    }
    const stored = parseOutput(step.outputJson);
    if (stored?.ok !== true) {
      problems.push(`${label}: ${item.tool_call_id} did not return a successful result.`);
      return resolved;
    }

    if (item.path === undefined) {
      if (options.requirePath) problems.push(`${label}: no field path was given.`);
      return resolved;
    }
    const found = lookupPath(stored, item.path);
    if (!found.found) {
      problems.push(
        found.reason === 'truncated'
          ? `${label}: the stored result was cut short, so ${item.path} cannot be verified.`
          : `${label}: ${item.path} is not in the result of ${item.tool_call_id}.`,
      );
      return resolved;
    }
    if (item.quote !== undefined && !sameValue(found.value, item.quote)) {
      problems.push(`${label}: the quote does not match the value at ${item.path}.`);
    }
    return resolved;
  });

  return { valid: problems.length === 0, problems, evidence };
}

export interface EvidenceInspection {
  verified: boolean;
  problem: string | null;
  value: string | null;
}

export function inspectEvidence(entry: EvidenceEntry, steps: EvidenceStep[]): EvidenceInspection {
  const check = validateEvidence({ evidence: [entry] }, steps, { requirePath: true });
  const step = steps.find((candidate) => candidate.id === entry.tool_call_id);
  const stored = step ? parseOutput(step.outputJson) : null;
  const found = stored && entry.path !== undefined ? lookupPath(stored, entry.path) : null;
  const raw = found?.found ? found.value : undefined;
  let value: string | null = null;
  if (raw !== undefined) value = typeof raw === 'string' ? raw : JSON.stringify(raw);
  return { verified: check.valid, problem: check.problems[0] ?? null, value };
}
