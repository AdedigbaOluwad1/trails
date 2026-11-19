import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getCaseById } from '../db/repos/cases';
import { getLatestInvestigationForCase } from '../db/repos/investigations';
import { listSteps } from '../db/repos/steps';
import { getToolVersionById } from '../db/repos/tools';
import type { ResponseField } from '../gateway/shape';
import { toolDefinitionSchema } from '../schemas/tools';
import { factsFrom } from './traceFacts';
import { HttpError } from '../errors';

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export async function getCaseTrace(db: Db, scope: Scope, caseId: string, includeRaw = false) {
  const row = await getCaseById(db, scope, caseId);
  if (!row) throw new HttpError(404, 'not_found', 'That case does not exist.');
  const investigation = await getLatestInvestigationForCase(db, scope, caseId);
  const steps = investigation ? await listSteps(db, scope, investigation.id) : [];
  const fieldsByVersion = new Map<string, ResponseField[]>();
  for (const id of new Set(steps.map((s) => s.toolVersionId).filter((v): v is string => !!v))) {
    const version = await getToolVersionById(db, scope, id);
    const parsed = version
      ? toolDefinitionSchema.safeParse(parse(version.definitionJson))
      : undefined;
    fieldsByVersion.set(id, parsed?.success ? parsed.data.response.fields : []);
  }
  let toolIndex = 0;
  return {
    case_id: caseId,
    investigation_id: investigation?.id ?? null,
    currency: row.currency,
    steps: steps.map((step) => {
      const output = parse(step.outputJson);
      const audit =
        step.kind === 'tool' && output && typeof output === 'object'
          ? (output as { ok?: unknown; output?: unknown; error?: unknown })
          : null;
      const errorCode =
        audit && audit.error && typeof audit.error === 'object'
          ? String((audit.error as { code?: unknown }).code ?? 'error')
          : typeof audit?.error === 'string'
            ? audit.error
            : null;
      return {
        ws_seq: step.wsSeq,
        seq: step.seq,
        kind: step.kind === 'tool' ? ('tool_result' as const) : step.kind,
        tool: step.toolName,
        tool_version_id: step.toolVersionId,
        step_ref: step.kind === 'tool' ? `S${++toolIndex}` : null,
        tool_ok: audit ? audit.ok === true : null,
        tool_error: audit && audit.ok !== true ? errorCode : null,
        facts: audit
          ? factsFrom(
              audit.ok === true ? audit.output : undefined,
              fieldsByVersion.get(step.toolVersionId ?? '') ?? [],
            )
          : null,
        input: includeRaw ? parse(step.inputJson) : null,
        output: includeRaw ? output : null,
        latency_ms: step.latencyMs,
        hash: step.hash,
        created_at: step.createdAt,
      };
    }),
  };
}
