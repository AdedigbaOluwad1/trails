import type { Decision } from './decision';

export interface EvidenceStep {
  id: string;
  seq: number;
  kind: string;
  outputJson: string;
}

export interface EvidenceCheck {
  valid: boolean;
  problems: string[];
  evidence: Decision['evidence'];
}

const SHORT_REF = /^\s*S(\d+)\s*$/i;

function toolSucceeded(outputJson: string): boolean {
  try {
    const parsed = JSON.parse(outputJson) as { ok?: unknown } | null;
    return parsed?.ok === true;
  } catch {
    return false;
  }
}

export function validateEvidence(
  decision: Pick<Decision, 'evidence'>,
  steps: EvidenceStep[],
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
    if (step.kind !== 'tool') {
      problems.push(`${label}: ${item.tool_call_id} is not a tool call.`);
    } else if (!toolSucceeded(step.outputJson)) {
      problems.push(`${label}: ${item.tool_call_id} did not return a successful result.`);
    }
    return { ...item, tool_call_id: step.id };
  });

  return { valid: problems.length === 0, problems, evidence };
}
