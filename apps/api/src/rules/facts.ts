import type { EvidenceCheck, EvidenceStep } from '../agent/evidence';
import type { Facts } from './evaluate';

export interface FactStep extends EvidenceStep {
  toolName: string | null;
}

export interface FactInput {
  caseFields: Record<string, unknown>;
  decision: Record<string, unknown>;
  evidence: EvidenceCheck;
  steps: readonly FactStep[];
}

function toolOutputs(steps: readonly FactStep[]): Facts['tool'] {
  const outputs: Facts['tool'] = {};
  for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
    if (step.kind !== 'tool' || !step.toolName) continue;
    try {
      const parsed = JSON.parse(step.outputJson) as {
        ok?: unknown;
        output?: unknown;
        data?: unknown;
      };
      const body = parsed.output ?? parsed.data;
      if (parsed.ok === true && body !== null && typeof body === 'object') {
        outputs[step.toolName] = body as Record<string, unknown>;
      }
    } catch {
      continue;
    }
  }
  return outputs;
}

const FREE_TEXT_KEYS = new Set(['evidence', 'customer_message', 'reasoning']);

export function buildFacts(input: FactInput): Facts {
  const decision = Object.fromEntries(
    Object.entries(input.decision).filter(([key]) => !FREE_TEXT_KEYS.has(key)),
  );
  return {
    case: input.caseFields,
    decision,
    evidence: {
      count: input.evidence.evidence.length,
      valid: input.evidence.valid,
      distinct_steps: new Set(input.evidence.evidence.map((e) => e.tool_call_id)).size,
    },
    tool: toolOutputs(input.steps),
  };
}
