import type { Db } from '../db/client';
import { scopeFor } from '../db/scope';
import { getBreakGlassGrantAcrossWorkspaces } from '../db/repos/breakGlass';
import { getCaseById } from '../db/repos/cases';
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
  const entry = await appendEntry(
    db,
    scope,
    {
      kind: 'break_glass_read',
      caseId: row.id,
      payload: { grant_id: grant.id, operator: input.operator, reason: grant.reason },
    },
    { now: input.now },
  );
  return {
    grant_id: grant.id,
    case_id: row.id,
    state: row.state,
    intake: JSON.parse(row.intakeJson) as Record<string, unknown>,
    read_logged_at: entry.createdAt,
  };
}
