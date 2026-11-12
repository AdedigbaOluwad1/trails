import type { z } from '@hono/zod-openapi';
import { HttpError } from '../errors';
import { DEMO_BANK_HOST } from '../demoBank/app';
import { getConnectionByName, insertConnection } from '../db/repos/connections';
import { getToolByName } from '../db/repos/tools';
import { getCaseTypeByKey } from '../db/repos/caseTypes';
import { newId } from '../db/ids';
import { ID_PREFIXES } from '@trails/shared';
import { PACKS, findPack } from '../packs';
import { caseTypeDefinitionSchema, packSchema } from '../schemas/caseTypes';
import { probeFields, probeInputFrom, type ProbeField } from '../health/probeInput';
import { toolDefinitionSchema } from '../schemas/tools';
import { createCaseType, publishCaseTypeVersion, type CaseTypeServiceDeps } from './caseTypes';
import { createTool, publishToolVersion } from './tools';

export type PackServiceDeps = CaseTypeServiceDeps & { provisionDemoConnection?: boolean };

function packProbeFields(pack: z.infer<typeof packSchema>): ProbeField[] {
  const seen = new Map<string, ProbeField>();
  for (const entry of pack.tools) {
    for (const field of probeFields(toolDefinitionSchema.parse(entry.definition))) {
      if (!seen.has(field.name)) seen.set(field.name, field);
    }
  }
  return [...seen.values()];
}

export async function listAllPacks(deps: PackServiceDeps) {
  const items = [];
  for (const raw of PACKS) {
    const pack = packSchema.parse(raw);
    items.push({
      probe_fields: packProbeFields(pack),
      key: pack.key,
      name: pack.name,
      description: pack.description,
      tool_count: pack.tools.length,
      connection_key: pack.connection?.key ?? null,
      imported: Boolean(await getCaseTypeByKey(deps.db, deps.scope, pack.key)),
    });
  }
  return items;
}

async function ensureConnection(
  deps: PackServiceDeps,
  base: { key: string; base_url: string },
  mapped: string | undefined,
  provisionDemo: boolean,
) {
  const name = mapped ?? base.key;
  if (await getConnectionByName(deps.db, deps.scope, name)) return { name, missing: false };
  const isDemo =
    new URL(base.base_url).hostname === DEMO_BANK_HOST && mapped === undefined && provisionDemo;
  if (!isDemo) return { name, missing: true };
  const now = (deps.now ?? Date.now)();
  await insertConnection(deps.db, deps.scope, {
    id: newId(ID_PREFIXES.connection, now),
    name,
    baseUrl: base.base_url,
    allowedHostsJson: JSON.stringify([DEMO_BANK_HOST]),
    authType: 'none',
    authHeaderName: null,
    secretCiphertext: null,
    secretIv: null,
    secretUpdatedAt: null,
    createdAt: now,
    updatedAt: now,
  });
  return { name, missing: false };
}

function withoutNulls(record: Record<string, string | number | boolean | null>) {
  return Object.fromEntries(
    Object.entries(record).filter(
      (item): item is [string, string | number | boolean] => item[1] !== null,
    ),
  );
}

export async function importPack(
  deps: PackServiceDeps,
  key: string,
  connectionMap: Record<string, string>,
  probeSample: Record<string, string | number | boolean> = {},
) {
  const raw = findPack(key);
  if (!raw) throw new HttpError(404, 'not_found', 'That pack does not exist.');
  const pack = packSchema.parse(raw);

  const sourceKey = pack.connection?.key;
  let connectionName: string | undefined;
  if (pack.connection && sourceKey) {
    const ensured = await ensureConnection(
      deps,
      pack.connection,
      connectionMap[sourceKey],
      deps.provisionDemoConnection !== false,
    );
    if (ensured.missing) {
      throw new HttpError(
        409,
        'missing_connections',
        `Create a connection named ${ensured.name} first, or map ${sourceKey} to one that exists.`,
        { missing_connections: [sourceKey] },
      );
    }
    connectionName = ensured.name;
  }

  const toolIds: string[] = [];
  for (const entry of pack.tools) {
    const definition = toolDefinitionSchema.parse(entry.definition);
    const renamed =
      connectionName && definition.connection === sourceKey
        ? { ...definition, connection: connectionName }
        : definition;
    const probeInput = probeInputFrom(renamed, withoutNulls(entry.sample), probeSample);
    const mapped = probeInput
      ? { ...renamed, health: { probe_input: probeInput, interval_seconds: 300 } }
      : renamed;
    const existing = await getToolByName(deps.db, deps.scope, mapped.name);
    if (existing) {
      await publishToolVersion(deps, existing.id, mapped);
      toolIds.push(existing.id);
    } else {
      toolIds.push((await createTool(deps, mapped)).id);
    }
  }

  const definition = caseTypeDefinitionSchema.parse(pack.case_type);
  const existing = await getCaseTypeByKey(deps.db, deps.scope, definition.key);
  if (existing) {
    const version = await publishCaseTypeVersion(deps, existing.id, definition);
    return {
      case_type_id: existing.id,
      case_type_version_id: version.id,
      tool_ids: toolIds,
      missing_connections: [],
    };
  }
  const created = await createCaseType(deps, definition);
  return {
    case_type_id: created.id,
    case_type_version_id: created.current!.id,
    tool_ids: toolIds,
    missing_connections: [],
  };
}
