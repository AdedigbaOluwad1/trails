import { ID_PREFIXES } from '@trails/shared';
import { canonicalJson, sha256Hex } from '../ledger/canonical';
import type { CaseTypeDefinitionData } from '../agent/composer';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import {
  caseTypeCurrentVersionUpdate,
  caseTypeInsert,
  caseTypeVersionInsert,
  countOpenCases,
  getCaseTypeById,
  getCaseTypeVersionById,
  listCaseTypeVersions,
  listCaseTypes,
  type CaseTypeRow,
  type CaseTypeVersionRow,
} from '../db/repos/caseTypes';
import { getToolByName } from '../db/repos/tools';
import { HttpError } from '../errors';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { FACT_PATTERN } from '../schemas/rules';
import { getToolVersionById } from '../db/repos/tools';

export interface CaseTypeServiceDeps {
  db: Db;
  scope: Scope;
  actor: string;
  now?: () => number;
}

function parseDefinition(row: CaseTypeVersionRow): CaseTypeDefinitionData {
  return caseTypeDefinitionSchema.parse(JSON.parse(row.definitionJson));
}

export function toCaseTypeVersion(row: CaseTypeVersionRow) {
  return {
    id: row.id,
    version: row.version,
    definition: parseDefinition(row),
    definition_hash: row.definitionHash,
    published_by: row.publishedBy,
    created_at: row.createdAt,
  };
}

function factsUsed(expression: unknown, found: Set<string>) {
  if (expression === null || typeof expression !== 'object') return;
  const record = expression as Record<string, unknown>;
  if (typeof record.fact === 'string') found.add(record.fact);
  for (const key of ['all', 'any']) {
    const list = record[key];
    if (Array.isArray(list)) list.forEach((item) => factsUsed(item, found));
  }
  if (record.not) factsUsed(record.not, found);
}

async function assertUsable(deps: CaseTypeServiceDeps, definition: CaseTypeDefinitionData) {
  const problems: string[] = [];
  for (const ref of definition.tools) {
    const tool = await getToolByName(deps.db, deps.scope, ref.name);
    if (!tool || tool.status !== 'active' || !tool.currentVersionId) {
      problems.push(`The tool ${ref.name} does not exist or is archived.`);
    }
  }
  const toolNames = new Set(definition.tools.map((t) => t.name));
  const fieldKeys = new Set(definition.intake.fields.map((f) => f.key));
  const inquiryKeys = new Set(
    definition.actions
      .filter((a) => a.kind === 'internal' && a.operation === 'inquiry')
      .map((a) => a.key),
  );
  const facts = new Set<string>();
  definition.rules.forEach((rule) => factsUsed(rule.when, facts));
  for (const fact of facts) {
    if (!FACT_PATTERN.test(fact)) continue;
    const [namespace, second] = fact.split('.');
    if (namespace === 'tool' && second && !toolNames.has(second)) {
      problems.push(`A rule uses ${fact} but the case type does not use the tool ${second}.`);
    }
    if (namespace === 'case' && second && !fieldKeys.has(second)) {
      problems.push(`A rule uses ${fact} but the intake has no field ${second}.`);
    }
    if (namespace === 'inquiry' && second && !inquiryKeys.has(second)) {
      problems.push(`A rule uses ${fact} but the case type has no inquiry action ${second}.`);
    }
  }
  if (problems.length > 0) {
    throw new HttpError(400, 'invalid_case_type', problems[0] ?? 'Invalid case type.', {
      problems,
    });
  }
}

async function loadOrThrow(deps: CaseTypeServiceDeps, id: string) {
  const row = await getCaseTypeById(deps.db, deps.scope, id);
  if (!row) throw new HttpError(404, 'not_found', 'That case type does not exist.');
  return row;
}

export async function listAllCaseTypes(deps: CaseTypeServiceDeps) {
  const rows = await listCaseTypes(deps.db, deps.scope);
  const items = [];
  for (const row of rows) {
    const version = row.currentVersionId
      ? await getCaseTypeVersionById(deps.db, deps.scope, row.currentVersionId)
      : undefined;
    items.push({
      id: row.id,
      key: row.key,
      name: row.name,
      status: row.status,
      current_version: version?.version ?? null,
      current_version_id: version?.id ?? null,
      open_cases: await countOpenCases(deps.db, deps.scope, row.id),
      updated_at: version?.createdAt ?? row.createdAt,
    });
  }
  return items;
}

export async function getCaseTypeDetail(deps: CaseTypeServiceDeps, id: string) {
  const row = await loadOrThrow(deps, id);
  const current = row.currentVersionId
    ? await getCaseTypeVersionById(deps.db, deps.scope, row.currentVersionId)
    : undefined;
  const versions = await listCaseTypeVersions(deps.db, deps.scope, row.id);
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    status: row.status,
    current: current ? toCaseTypeVersion(current) : null,
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      published_by: v.publishedBy,
      created_at: v.createdAt,
    })),
  };
}

async function append(
  deps: CaseTypeServiceDeps,
  caseType: CaseTypeRow,
  definition: CaseTypeDefinitionData,
  isNew: boolean,
) {
  const now = (deps.now ?? Date.now)();
  const hash = await sha256Hex(canonicalJson(definition));
  const existing = await listCaseTypeVersions(deps.db, deps.scope, caseType.id);
  const latest = existing[0];
  if (latest && latest.definitionHash === hash) return latest;

  const row: CaseTypeVersionRow = {
    id: newId(ID_PREFIXES.caseTypeVersion, now),
    workspaceId: deps.scope.workspaceId,
    caseTypeId: caseType.id,
    version: (latest?.version ?? 0) + 1,
    definitionJson: canonicalJson(definition),
    definitionHash: hash,
    publishedBy: deps.actor,
    createdAt: now,
  };
  try {
    await runAtomically(deps.db, [
      ...(isNew
        ? [caseTypeInsert(deps.db, deps.scope, { ...caseType, currentVersionId: null })]
        : []),
      caseTypeVersionInsert(deps.db, deps.scope, row),
      caseTypeCurrentVersionUpdate(deps.db, deps.scope, caseType.id, row.id, definition.name),
    ]);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw new HttpError(409, 'conflict', 'Another change to this case type was saved first.');
  }
  return row;
}

export async function createCaseType(
  deps: CaseTypeServiceDeps,
  definition: CaseTypeDefinitionData,
) {
  await assertUsable(deps, definition);
  const now = (deps.now ?? Date.now)();
  const row: CaseTypeRow = {
    id: newId(ID_PREFIXES.caseType, now),
    workspaceId: deps.scope.workspaceId,
    key: definition.key,
    name: definition.name,
    currentVersionId: null,
    status: 'active',
    createdAt: now,
  };
  try {
    await append(deps, row, definition, true);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      throw new HttpError(409, 'duplicate', 'A case type with that key already exists.', {
        field: 'key',
      });
    }
    throw error;
  }
  return getCaseTypeDetail(deps, row.id);
}

export async function publishCaseTypeVersion(
  deps: CaseTypeServiceDeps,
  id: string,
  definition: CaseTypeDefinitionData,
) {
  const caseType = await loadOrThrow(deps, id);
  if (definition.key !== caseType.key) {
    throw new HttpError(400, 'key_mismatch', 'A case type cannot change its key.', {
      field: 'key',
    });
  }
  await assertUsable(deps, definition);
  return toCaseTypeVersion(await append(deps, caseType, definition, false));
}

export interface PinnedCaseType {
  caseTypeId: string;
  caseTypeVersionId: string;
  definition: CaseTypeDefinitionData;
  toolVersions: Record<string, string>;
}

export async function pinCaseTypeForInvestigation(
  deps: Pick<CaseTypeServiceDeps, 'db' | 'scope'>,
  caseTypeVersionId: string,
): Promise<PinnedCaseType> {
  const version = await getCaseTypeVersionById(deps.db, deps.scope, caseTypeVersionId);
  if (!version) throw new HttpError(404, 'not_found', 'That case type version does not exist.');
  const definition = parseDefinition(version);
  const toolVersions: Record<string, string> = {};
  for (const ref of definition.tools) {
    const tool = await getToolByName(deps.db, deps.scope, ref.name);
    const current = tool?.currentVersionId
      ? await getToolVersionById(deps.db, deps.scope, tool.currentVersionId)
      : undefined;
    if (!tool || tool.status !== 'active' || !current) {
      throw new HttpError(409, 'tool_unavailable', `The tool ${ref.name} is not available.`);
    }
    toolVersions[ref.name] = current.id;
  }
  return {
    caseTypeId: version.caseTypeId,
    caseTypeVersionId: version.id,
    definition,
    toolVersions,
  };
}
