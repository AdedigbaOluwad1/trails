import { ID_PREFIXES } from '@trails/shared';
import { canonicalJson, sha256Hex } from '../ledger/canonical';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import { getConnectionByName } from '../db/repos/connections';
import {
  getToolById,
  getToolVersionById,
  listToolVersions,
  listTools,
  toolCurrentVersionUpdate,
  toolInsert,
  toolVersionInsert,
  type ToolRow,
  type ToolVersionRow,
} from '../db/repos/tools';
import {
  getToolHealth,
  listAllToolHealth,
  listToolChecks,
  type ToolHealthRow,
} from '../db/repos/toolHealth';
import { HttpError } from '../errors';
import { toolDefinitionSchema } from '../schemas/tools';
import type { ToolDefinitionData } from '../gateway/inputs';

export interface ToolServiceDeps {
  db: Db;
  scope: Scope;
  actor: string;
  now?: () => number;
}

const UNKNOWN_HEALTH = {
  state: 'unknown' as const,
  latency_ms: null,
  last_checked_at: null,
  consecutive_failures: 0,
  consecutive_passes: 0,
  drift: false,
  drift_detail: null,
};

function toHealth(row: ToolHealthRow | undefined) {
  if (!row) return UNKNOWN_HEALTH;
  return {
    state: row.state,
    latency_ms: row.latencyMs,
    last_checked_at: row.lastCheckedAt,
    consecutive_failures: row.consecutiveFailures,
    consecutive_passes: row.consecutivePasses,
    drift: row.drift,
    drift_detail: row.driftDetail,
  };
}

function parseDefinition(row: ToolVersionRow): ToolDefinitionData {
  return toolDefinitionSchema.parse(JSON.parse(row.definitionJson));
}

export function toVersion(row: ToolVersionRow) {
  return {
    id: row.id,
    version: row.version,
    definition: parseDefinition(row),
    definition_hash: row.definitionHash,
    created_by: row.createdBy,
    created_at: row.createdAt,
  };
}

async function currentVersion(deps: ToolServiceDeps, tool: ToolRow) {
  const row = tool.currentVersionId
    ? await getToolVersionById(deps.db, deps.scope, tool.currentVersionId)
    : undefined;
  if (!row) throw new HttpError(500, 'tool_unreadable', 'The tool has no readable version.');
  return row;
}

async function loadOrThrow(deps: ToolServiceDeps, id: string) {
  const tool = await getToolById(deps.db, deps.scope, id);
  if (!tool) throw new HttpError(404, 'not_found', 'That tool does not exist.');
  return tool;
}

async function assertConnection(deps: ToolServiceDeps, definition: ToolDefinitionData) {
  const connection = await getConnectionByName(deps.db, deps.scope, definition.connection);
  if (!connection) {
    throw new HttpError(400, 'unknown_connection', 'The connection for this tool does not exist.', {
      field: 'connection',
    });
  }
}

export async function listAllTools(deps: ToolServiceDeps) {
  const rows = await listTools(deps.db, deps.scope);
  const healthById = new Map(
    (await listAllToolHealth(deps.db, deps.scope)).map((row) => [row.toolId, row]),
  );
  const items = [];
  for (const tool of rows) {
    const version = await currentVersion(deps, tool);
    const definition = parseDefinition(version);
    items.push({
      id: tool.id,
      name: tool.name,
      description: definition.description,
      connection: definition.connection,
      status: tool.status,
      current_version: version.version,
      current_version_id: version.id,
      health: toHealth(healthById.get(tool.id)),
      updated_at: version.createdAt,
    });
  }
  return items;
}

export async function getToolDetail(deps: ToolServiceDeps, id: string) {
  const tool = await loadOrThrow(deps, id);
  const current = await currentVersion(deps, tool);
  const versions = await listToolVersions(deps.db, deps.scope, tool.id);
  return {
    id: tool.id,
    name: tool.name,
    status: tool.status,
    current: toVersion(current),
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      created_by: v.createdBy,
      created_at: v.createdAt,
    })),
    health: toHealth(await getToolHealth(deps.db, deps.scope, tool.id)),
    recent_checks: (await listToolChecks(deps.db, deps.scope, tool.id)).map((c) => ({
      id: c.id,
      checked_at: c.checkedAt,
      ok: c.ok,
      latency_ms: c.latencyMs,
      drift: c.drift,
      error: c.error,
      source: c.source,
    })),
  };
}

async function append(
  deps: ToolServiceDeps,
  tool: ToolRow,
  definition: ToolDefinitionData,
  isNew: boolean,
) {
  const now = (deps.now ?? Date.now)();
  const hash = await sha256Hex(canonicalJson(definition));
  const existing = await listToolVersions(deps.db, deps.scope, tool.id);
  const latest = existing[0];
  if (latest && latest.definitionHash === hash) return { row: latest, created: false };

  const row: ToolVersionRow = {
    id: newId(ID_PREFIXES.toolVersion, now),
    workspaceId: deps.scope.workspaceId,
    toolId: tool.id,
    version: (latest?.version ?? 0) + 1,
    definitionJson: canonicalJson(definition),
    definitionHash: hash,
    createdBy: deps.actor,
    createdAt: now,
  };
  const statements = [
    ...(isNew ? [toolInsert(deps.db, deps.scope, { ...tool, currentVersionId: null })] : []),
    toolVersionInsert(deps.db, deps.scope, row),
    toolCurrentVersionUpdate(deps.db, deps.scope, tool.id, row.id),
  ];
  try {
    await runAtomically(deps.db, statements);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw new HttpError(409, 'conflict', 'Another change to this tool was saved first. Reload.');
  }
  return { row, created: true };
}

export async function createTool(deps: ToolServiceDeps, definition: ToolDefinitionData) {
  await assertConnection(deps, definition);
  const now = (deps.now ?? Date.now)();
  const tool: ToolRow = {
    id: newId(ID_PREFIXES.tool, now),
    workspaceId: deps.scope.workspaceId,
    name: definition.name,
    currentVersionId: null,
    status: 'active',
    createdAt: now,
  };
  try {
    await append(deps, tool, definition, true);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      throw new HttpError(409, 'duplicate', 'A tool with that name already exists.', {
        field: 'name',
      });
    }
    throw error;
  }
  return getToolDetail(deps, tool.id);
}

export async function publishToolVersion(
  deps: ToolServiceDeps,
  id: string,
  definition: ToolDefinitionData,
) {
  const tool = await loadOrThrow(deps, id);
  if (definition.name !== tool.name) {
    throw new HttpError(400, 'name_mismatch', 'A tool cannot be renamed by a new version.', {
      field: 'name',
    });
  }
  await assertConnection(deps, definition);
  const { row } = await append(deps, tool, definition, false);
  return toVersion(row);
}
