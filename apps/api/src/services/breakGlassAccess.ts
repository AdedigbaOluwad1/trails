import type { Db } from '../db/client';
import { scopeFor } from '../db/scope';
import { getBreakGlassGrantAcrossWorkspaces } from '../db/repos/breakGlass';
import { getCaseById } from '../db/repos/cases';
import { getCaseTypeVersionById } from '../db/repos/caseTypes';
import { maskText } from '../gateway/mask';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { HttpError } from '../errors';
import { appendEntry } from '../ledger/writer';

export async function readCaseUnderGrant(
  db: Db,
  input: { grantId: string; caseId: string; operator: string; now?: () => number },
) {
  const now = (input.now ?? Date.now)();
  const grant = await getBreakGlassGrantAcrossWorkspaces(db, input.grantId);
  if (!grant || grant.operatorEmail.toLowerCase() !== input.operator.toLowerCase()) {
    throw new HttpError(404, 'not_found', 'That grant does not exist.');
  }
  if (grant.revokedAt !== null || now < grant.startsAt || now >= grant.expiresAt) {
    throw new HttpError(409, 'grant_not_active', 'That grant is not active.');
  }
  const allowed = JSON.parse(grant.caseIdsJson) as string[];
  if (!allowed.includes(input.caseId)) {
    throw new HttpError(404, 'not_found', 'That case is not covered by the grant.');
  }
  const scope = scopeFor(grant.workspaceId);
  const row = await getCaseById(db, scope, input.caseId);
  if (!row) throw new HttpError(404, 'not_found', 'That case does not exist.');
  const version = await getCaseTypeVersionById(db, scope, row.caseTypeVersionId);
  const parsed = version
    ? caseTypeDefinitionSchema.safeParse(JSON.parse(version.definitionJson))
    : null;
  const sensitive = parsed?.success
    ? new Set(parsed.data.intake.fields.filter((f) => f.sensitive || f.free_text).map((f) => f.key))
    : null;
  const intake = Object.fromEntries(
    Object.entries(JSON.parse(row.intakeJson) as Record<string, unknown>).map(([key, value]) => [
      key,
      (sensitive === null || sensitive.has(key)) &&
      (typeof value === 'string' || typeof value === 'number')
        ? maskText(String(value))
        : value,
    ]),
  );
  const entry = await appendEntry(
    db,
    scope,
    {
      kind: 'break_glass_read',
      caseId: row.id,
      input: { grant_id: grant.id, operator: input.operator, reason: grant.reason },
      payload: { grant_id: grant.id, operator: input.operator, reason: grant.reason },
    },
    { now: input.now },
  );
  return {
    grant_id: grant.id,
    case_id: row.id,
    state: row.state,
    intake,
    masked_fields: [...(sensitive ?? Object.keys(intake))],
    read_logged_at: entry.createdAt,
  };
}
