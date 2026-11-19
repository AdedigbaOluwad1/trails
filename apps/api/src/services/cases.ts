import { ID_PREFIXES } from '@trails/shared';
import { canonicalJson } from '../ledger/canonical';
import type { CaseTypeDefinitionData } from '../agent/composer';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import { getCaseByIdempotencyKey, insertCase, type CaseRow } from '../db/repos/cases';
import { getCaseTypeByKey, getCaseTypeVersionById } from '../db/repos/caseTypes';
import { HttpError } from '../errors';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { validateIntake } from './intake';
import { COUNTER_METRICS, bumpCounter } from './platformCounters';
import { assertWorkspaceActive } from './workspaceStatus';

export interface CaseDeps {
  db: Db;
  scope: Scope;
  now?: () => number;
  onCreated?: (caseId: string) => Promise<void>;
}

export interface CreateCaseInput {
  caseType: string;
  externalRef?: string;
  intake: Record<string, unknown>;
  idempotencyKey: string;
}

const result = (row: CaseRow, created: boolean) => ({
  id: row.id,
  state: row.state,
  due_at: row.dueAt,
  created,
});

export async function createCase(deps: CaseDeps, input: CreateCaseInput) {
  await assertWorkspaceActive(deps.db, deps.scope.workspaceId);
  const caseType = await getCaseTypeByKey(deps.db, deps.scope, input.caseType);
  const version =
    caseType?.status === 'active' && caseType.currentVersionId
      ? await getCaseTypeVersionById(deps.db, deps.scope, caseType.currentVersionId)
      : undefined;
  if (!caseType || !version) {
    throw new HttpError(400, 'unknown_case_type', 'That case type does not exist or is archived.', {
      field: 'case_type',
    });
  }
  const definition: CaseTypeDefinitionData = caseTypeDefinitionSchema.parse(
    JSON.parse(version.definitionJson),
  );
  const intake = validateIntake(definition, input.intake);
  const intakeJson = canonicalJson(intake);

  const existing = await getCaseByIdempotencyKey(deps.db, deps.scope, input.idempotencyKey);
  if (existing) return replay(existing, caseType.id, intakeJson);

  const now = (deps.now ?? Date.now)();
  const amountField = definition.intake.amount_field;
  const amount = amountField ? intake[amountField] : undefined;
  const referenceField = definition.intake.reference_field;
  const reference = referenceField ? intake[referenceField] : undefined;
  const row: CaseRow = {
    id: newId(ID_PREFIXES.case, now),
    workspaceId: deps.scope.workspaceId,
    caseTypeId: caseType.id,
    caseTypeVersionId: version.id,
    externalRef: input.externalRef ?? (typeof reference === 'string' ? reference : null),
    idempotencyKey: input.idempotencyKey,
    intakeJson,
    amountMinor: typeof amount === 'number' ? amount : null,
    currency: definition.intake.currency,
    state: 'queued',
    sensitive: false,
    queue: null,
    resolvedBy: null,
    resolvedAt: null,
    dueAt: now + definition.sla_hours * 3_600_000,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await insertCase(deps.db, deps.scope, row);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const raced = await getCaseByIdempotencyKey(deps.db, deps.scope, input.idempotencyKey);
    if (raced) return replay(raced, caseType.id, intakeJson);
    throw error;
  }
  await bumpCounter(deps, COUNTER_METRICS.casesOpened);
  if (deps.onCreated) {
    try {
      await deps.onCreated(row.id);
    } catch {
      console.error(
        JSON.stringify({ level: 'error', msg: 'enqueue_case_failed', case_id: row.id }),
      );
    }
  }
  return result(row, true);
}

function replay(existing: CaseRow, caseTypeId: string, intakeJson: string) {
  if (existing.caseTypeId !== caseTypeId || existing.intakeJson !== intakeJson) {
    throw new HttpError(
      409,
      'idempotency_conflict',
      'That idempotency key was already used with different content.',
    );
  }
  return result(existing, false);
}
