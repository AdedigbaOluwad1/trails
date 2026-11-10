import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getCaseById } from '../db/repos/cases';
import { getLatestInvestigationForCase } from '../db/repos/investigations';
import { listSteps } from '../db/repos/steps';
import { HttpError } from '../errors';

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export async function getCaseTrace(db: Db, scope: Scope, caseId: string) {
  const row = await getCaseById(db, scope, caseId);
  if (!row) throw new HttpError(404, 'not_found', 'That case does not exist.');
  const investigation = await getLatestInvestigationForCase(db, scope, caseId);
  const steps = investigation ? await listSteps(db, scope, investigation.id) : [];
  return {
    case_id: caseId,
    investigation_id: investigation?.id ?? null,
    steps: steps.map((step) => {
      const output = parse(step.outputJson);
      const versionId =
        output && typeof output === 'object' && 'tool_version_id' in output
          ? (output as { tool_version_id?: unknown }).tool_version_id
          : null;
      return {
        ws_seq: step.seq,
        seq: step.seq,
        kind: step.kind === 'tool' ? ('tool_result' as const) : step.kind,
        tool: step.toolName,
        tool_version_id: typeof versionId === 'string' ? versionId : null,
        input: parse(step.inputJson),
        output,
        latency_ms: step.latencyMs,
        hash: step.hash,
        created_at: step.createdAt,
      };
    }),
  };
}
