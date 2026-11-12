import { ID_PREFIXES } from '@trails/shared';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import {
  getBreakGlassGrant,
  insertBreakGlassGrant,
  listBreakGlassGrants,
  revokeBreakGlassGrant,
  type BreakGlassRow,
} from '../db/repos/breakGlass';
import { getCaseById } from '../db/repos/cases';
import { countBreakGlassReads } from '../db/repos/ledger';
import { HttpError } from '../errors';
import { appendEntry } from '../ledger/writer';

export interface BreakGlassDeps {
  db: Db;
  scope: Scope;
  actor: string;
  now?: () => number;
}

function parseCaseIds(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function statusOf(row: BreakGlassRow, now: number) {
  if (row.revokedAt !== null) return 'revoked' as const;
  if (now >= row.expiresAt) return 'expired' as const;
  if (now < row.startsAt) return 'pending' as const;
  return 'active' as const;
}

export function toGrant(row: BreakGlassRow, now: number, reads = 0) {
  return {
    id: row.id,
    operator_email: row.operatorEmail,
    case_ids: parseCaseIds(row.caseIdsJson),
    reason: row.reason,
    requested_by: row.requestedBy,
    confirmed_by: row.confirmedBy,
    starts_at: row.startsAt,
    expires_at: row.expiresAt,
    revoked_at: row.revokedAt,
    status: statusOf(row, now),
    reads,
  };
}

export async function listGrants(db: Db, scope: Scope, now: number = Date.now()) {
  const rows = await listBreakGlassGrants(db, scope);
  const reads = await countBreakGlassReads(
    db,
    scope,
    rows.map((row) => row.id),
  );
  return { items: rows.map((row) => toGrant(row, now, reads.get(row.id) ?? 0)) };
}

export async function createGrant(
  deps: BreakGlassDeps,
  body: { operator_email: string; case_ids: string[]; reason: string; duration_minutes: number },
) {
  const { db, scope } = deps;
  const now = (deps.now ?? Date.now)();
  const caseIds = [...new Set(body.case_ids)];
  for (const caseId of caseIds) {
    if (!(await getCaseById(db, scope, caseId))) {
      throw new HttpError(404, 'not_found', `Case ${caseId} does not exist in this workspace.`);
    }
  }
  const row: BreakGlassRow = {
    id: newId(ID_PREFIXES.breakGlassGrant, now),
    workspaceId: scope.workspaceId,
    operatorEmail: body.operator_email.toLowerCase(),
    caseIdsJson: JSON.stringify(caseIds),
    reason: body.reason,
    requestedBy: deps.actor,
    confirmedBy: null,
    startsAt: now,
    expiresAt: now + body.duration_minutes * 60_000,
    revokedAt: null,
    createdAt: now,
  };
  await insertBreakGlassGrant(db, scope, row);
  await appendEntry(
    db,
    scope,
    {
      kind: 'break_glass_grant',
      input: {
        actor: deps.actor,
        change: 'granted',
        grant_id: row.id,
        operator_email: row.operatorEmail,
        reason: row.reason,
      },
      output: { case_ids: caseIds, starts_at: row.startsAt, expires_at: row.expiresAt },
    },
    { now: deps.now },
  );
  return toGrant(row, now);
}

export async function revokeGrant(deps: BreakGlassDeps, id: string) {
  const { db, scope } = deps;
  const now = (deps.now ?? Date.now)();
  const row = await getBreakGlassGrant(db, scope, id);
  if (!row) throw new HttpError(404, 'not_found', 'There is no grant with that ID.');
  if (row.revokedAt !== null || now >= row.expiresAt) {
    throw new HttpError(409, 'grant_ended', 'That grant has already ended.');
  }
  await revokeBreakGlassGrant(db, scope, id, now);
  await appendEntry(
    db,
    scope,
    {
      kind: 'break_glass_grant',
      input: { actor: deps.actor, change: 'revoked', grant_id: id },
      output: { revoked_at: now },
    },
    { now: deps.now },
  );
  const reads = await countBreakGlassReads(db, scope, [row.id]);
  return toGrant({ ...row, revokedAt: now }, now, reads.get(row.id) ?? 0);
}
