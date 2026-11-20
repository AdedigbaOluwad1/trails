import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getCaseById } from '../db/repos/cases';
import { getLatestInvestigationForCase } from '../db/repos/investigations';
import { listSteps } from '../db/repos/steps';
import { getToolVersionById } from '../db/repos/tools';
import type { ResponseField } from '../gateway/shape';
import { toolDefinitionSchema } from '../schemas/tools';
import { getCaseTypeVersionById } from '../db/repos/caseTypes';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { factsFrom } from './traceFacts';
import { stepSentence, stepTitle } from './traceSentences';
import { buildTimeline, type TimelineSource } from './moneyTimeline';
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
  const descriptionByVersion = new Map<string, string>();
  for (const id of new Set(steps.map((s) => s.toolVersionId).filter((v): v is string => !!v))) {
    const version = await getToolVersionById(db, scope, id);
    const parsed = version
      ? toolDefinitionSchema.safeParse(parse(version.definitionJson))
      : undefined;
    fieldsByVersion.set(id, parsed?.success ? parsed.data.response.fields : []);
    if (parsed?.success) descriptionByVersion.set(id, parsed.data.description);
  }
  const caseTypeVersion = await getCaseTypeVersionById(db, scope, row.caseTypeVersionId);
  const caseType = caseTypeVersion
    ? caseTypeDefinitionSchema.safeParse(parse(caseTypeVersion.definitionJson))
    : undefined;
  const outcomeLabels = new Map(
    (caseType?.success ? caseType.data.outcomes : []).map((o) => [o.key, o.label]),
  );
  let toolIndex = 0;
  const timelineSources: TimelineSource[] = [];
  const mapped = {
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
      const kind = step.kind === 'tool' ? ('tool_result' as const) : step.kind;
      const toolOk = audit ? audit.ok === true : null;
      const toolError = audit && audit.ok !== true ? errorCode : null;
      const facts = audit
        ? factsFrom(
            audit.ok === true ? audit.output : undefined,
            fieldsByVersion.get(step.toolVersionId ?? '') ?? [],
          )
        : null;
      const stepRef = step.kind === 'tool' ? `S${++toolIndex}` : null;
      if (audit && stepRef) {
        timelineSources.push({
          stepRef,
          tool: step.toolName ?? 'tool',
          ok: audit.ok === true,
          output:
            audit.ok === true && audit.output && typeof audit.output === 'object'
              ? (audit.output as Record<string, unknown>)
              : {},
          fields: fieldsByVersion.get(step.toolVersionId ?? '') ?? [],
        });
      }
      const sentenceInput = {
        kind,
        input: parse(step.inputJson),
        output,
        tool: step.toolName,
        toolDescription: descriptionByVersion.get(step.toolVersionId ?? ''),
        facts,
        toolOk,
        toolError,
        outcomeLabels,
        currency: row.currency,
      };
      return {
        ws_seq: step.wsSeq,
        seq: step.seq,
        kind,
        tool: step.toolName,
        tool_version_id: step.toolVersionId,
        step_ref: stepRef,
        tool_ok: toolOk,
        tool_error: toolError,
        facts,
        title: stepTitle(sentenceInput),
        sentence: stepSentence(sentenceInput),
        input: includeRaw ? parse(step.inputJson) : null,
        output: includeRaw ? output : null,
        latency_ms: step.latencyMs,
        hash: step.hash,
        created_at: step.createdAt,
      };
    }),
  };
  return { ...mapped, timeline: buildTimeline(timelineSources) };
}
