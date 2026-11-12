import { ID_PREFIXES } from '@trails/shared';
import { canonicalJson, sha256Hex } from '../ledger/canonical';
import type { CaseTypeDefinitionData } from '../agent/composer';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import { scopeFor, type Scope } from '../db/scope';
import { getCaseTypeByKey, getCaseTypeVersionById } from '../db/repos/caseTypes';
import {
  getIntakeEndpointByIdAcrossWorkspaces,
  getIntakeEndpointByName,
  insertIntakeEndpoint,
  listIntakeEndpoints,
  type IntakeEndpointRow,
} from '../db/repos/intakeEndpoints';
import { HttpError } from '../errors';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { readPath } from '../gateway/shape';
import {
  deriveWorkspaceKey,
  openSecret,
  sealSecret,
  secretContext,
  SecretsError,
} from '../security/secrets';
import { createCase } from './cases';
import { parseCsv } from './csv';
import { checkMappingTargets, mapPayload, type MappingEntry } from './intakeMapping';

export interface IntakeDeps {
  db: Db;
  scope: Scope;
  masterKey: string | undefined;
  actor: string;
  now?: () => number;
}

const MAX_CSV_ROWS = 1000;
const encoder = new TextEncoder();

async function loadDefinition(deps: Pick<IntakeDeps, 'db' | 'scope'>, key: string) {
  const caseType = await getCaseTypeByKey(deps.db, deps.scope, key);
  const version =
    caseType?.status === 'active' && caseType.currentVersionId
      ? await getCaseTypeVersionById(deps.db, deps.scope, caseType.currentVersionId)
      : undefined;
  if (!version) throw new HttpError(404, 'not_found', 'That case type does not exist.');
  return caseTypeDefinitionSchema.parse(JSON.parse(version.definitionJson));
}

function secretError(error: unknown): never {
  if (error instanceof SecretsError) {
    throw new HttpError(
      error.code === 'not_configured' ? 503 : 500,
      error.code === 'not_configured' ? 'secrets_not_configured' : 'secret_unreadable',
      error.code === 'not_configured'
        ? 'Secret storage is not configured on this deployment.'
        : 'The stored secret could not be read.',
    );
  }
  throw error;
}

function parseJson<T>(json: string | null, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export interface IntakeRoute {
  path: string;
  equals: string;
  case_type: string;
  mapping?: MappingEntry[];
}

export function toEndpoint(row: IntakeEndpointRow) {
  return {
    id: row.id,
    name: row.name,
    case_type: row.caseTypeKey,
    mapping: parseJson<MappingEntry[]>(row.mappingJson, []),
    routes: parseJson<IntakeRoute[]>(row.routesJson, []),
    idempotency_path: row.idempotencyPath,
    event_filter: parseJson<{ path: string; equals: string } | null>(row.eventFilterJson, null),
    url: `/api/v1/intake/${row.id}`,
    created_at: row.createdAt,
  };
}

export async function listAllIntakeEndpoints(deps: IntakeDeps) {
  return (await listIntakeEndpoints(deps.db, deps.scope)).map(toEndpoint);
}

export interface CreateEndpointInput {
  name: string;
  caseType: string;
  mapping: MappingEntry[];
  routes?: IntakeRoute[];
  idempotencyPath?: string;
  eventFilter?: { path: string; equals: string };
}

export async function createIntakeEndpoint(deps: IntakeDeps, input: CreateEndpointInput) {
  const definition = await loadDefinition(deps, input.caseType);
  checkMappingTargets(definition, input.mapping);
  for (const route of input.routes ?? []) {
    const routed = await loadDefinition(deps, route.case_type);
    checkMappingTargets(routed, route.mapping ?? input.mapping);
  }
  if (await getIntakeEndpointByName(deps.db, deps.scope, input.name)) {
    throw new HttpError(409, 'duplicate', 'An endpoint with that name already exists.', {
      field: 'name',
    });
  }
  const now = (deps.now ?? Date.now)();
  const id = newId(ID_PREFIXES.intakeEndpoint, now);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  let sealed;
  try {
    const key = await deriveWorkspaceKey(deps.masterKey, deps.scope.workspaceId);
    sealed = await sealSecret(key, secret, secretContext(deps.scope.workspaceId, id));
  } catch (error) {
    return secretError(error);
  }
  const row = {
    id,
    name: input.name,
    caseTypeKey: input.caseType,
    mappingJson: JSON.stringify(input.mapping),
    routesJson: input.routes?.length ? JSON.stringify(input.routes) : null,
    idempotencyPath: input.idempotencyPath ?? null,
    eventFilterJson: input.eventFilter ? JSON.stringify(input.eventFilter) : null,
    secretCiphertext: sealed.ciphertext,
    secretIv: sealed.iv,
    createdBy: deps.actor,
    createdAt: now,
  };
  try {
    await insertIntakeEndpoint(deps.db, deps.scope, row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'duplicate', 'An endpoint with that name already exists.');
    }
    throw error;
  }
  return {
    endpoint: toEndpoint({ ...row, workspaceId: deps.scope.workspaceId }),
    signing_secret: secret,
  };
}

export async function previewMapping(
  deps: Pick<IntakeDeps, 'db' | 'scope'>,
  input: { caseType: string; mapping: MappingEntry[]; payload: unknown },
) {
  const definition = await loadDefinition(deps, input.caseType);
  checkMappingTargets(definition, input.mapping);
  return mapPayload(definition, input.mapping, input.payload);
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16));
}

export async function verifySignature(secret: string, rawBody: string, header: string | undefined) {
  const hex = /^sha256=([0-9a-fA-F]{64})$/.exec(header ?? '')?.[1];
  const signature = hex ? hexToBytes(hex) : null;
  if (!signature) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  return crypto.subtle.verify('HMAC', key, signature, encoder.encode(rawBody));
}

export async function signBody(secret: string, rawBody: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody)));
  return `sha256=${Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function receiveWebhook(
  deps: {
    db: Db;
    masterKey: string | undefined;
    now?: () => number;
    onCreated?: (scope: Scope, caseId: string) => Promise<void>;
  },
  endpointId: string,
  rawBody: string,
  signatureHeader: string | undefined,
) {
  const endpoint = await getIntakeEndpointByIdAcrossWorkspaces(deps.db, endpointId);
  if (!endpoint) throw new HttpError(404, 'not_found', 'That endpoint does not exist.');
  const scope = scopeFor(endpoint.workspaceId);

  let secret: string;
  try {
    const key = await deriveWorkspaceKey(deps.masterKey, endpoint.workspaceId);
    secret = await openSecret(
      key,
      { ciphertext: endpoint.secretCiphertext, iv: endpoint.secretIv },
      secretContext(endpoint.workspaceId, endpoint.id),
    );
  } catch (error) {
    return secretError(error);
  }
  if (!(await verifySignature(secret, rawBody, signatureHeader))) {
    throw new HttpError(401, 'bad_signature', 'The signature did not match.');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, 'invalid_json', 'The body is not valid JSON.');
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new HttpError(400, 'invalid_json', 'The body must be a JSON object.');
  }

  const filter = parseJson<{ path: string; equals: string } | null>(endpoint.eventFilterJson, null);
  if (filter && String(readPath(payload, filter.path)) !== filter.equals) {
    return { ignored: true as const };
  }

  const route = parseJson<IntakeRoute[]>(endpoint.routesJson, []).find(
    (candidate) => String(readPath(payload, candidate.path)) === candidate.equals,
  );
  const caseTypeKey = route?.case_type ?? endpoint.caseTypeKey;
  const definition = await loadDefinition({ db: deps.db, scope }, caseTypeKey);
  const mapped = mapPayload(
    definition,
    route?.mapping ?? parseJson<MappingEntry[]>(endpoint.mappingJson, []),
    payload,
  );
  if (mapped.errors.length > 0) {
    throw new HttpError(400, 'invalid_intake', mapped.errors[0]!.message, {
      problems: mapped.errors,
    });
  }
  const given = endpoint.idempotencyPath ? readPath(payload, endpoint.idempotencyPath) : undefined;
  const idempotencyKey =
    typeof given === 'string' || typeof given === 'number'
      ? `${endpoint.id}:${given}`.slice(0, 120)
      : `${endpoint.id}:${(await sha256Hex(rawBody)).slice(0, 40)}`;
  return createCase(
    {
      db: deps.db,
      scope,
      now: deps.now,
      onCreated: deps.onCreated && ((id) => deps.onCreated!(scope, id)),
    },
    {
      caseType: caseTypeKey,
      intake: mapped.intake,
      idempotencyKey,
    },
  );
}

export async function importCsv(
  deps: Pick<IntakeDeps, 'db' | 'scope' | 'now'> & {
    onCreated?: (caseId: string) => Promise<void>;
  },
  input: { caseType: string; csv: string; columnMap: Record<string, string> },
) {
  const definition: CaseTypeDefinitionData = await loadDefinition(deps, input.caseType);
  const rows = parseCsv(input.csv);
  const header = rows.shift();
  if (!header) throw new HttpError(400, 'empty_csv', 'The CSV has no header row.');
  if (rows.length > MAX_CSV_ROWS) {
    throw new HttpError(400, 'too_many_rows', `Import at most ${MAX_CSV_ROWS} rows at a time.`);
  }
  const columns = new Map(header.map((name, index) => [name.trim(), index]));
  const mapping = definition.intake.fields.flatMap((field) => {
    const column = input.columnMap[field.key] ?? field.key;
    return columns.has(column) ? [{ field: field.key, index: columns.get(column)! }] : [];
  });

  const result = { created: 0, duplicates: 0, rejected: [] as { row: number; message: string }[] };
  for (const [offset, cells] of rows.entries()) {
    const rowNumber = offset + 2;
    const payload: Record<string, unknown> = {};
    for (const { field, index } of mapping) payload[field] = cells[index]?.trim() ?? '';
    const mapped = mapPayload(
      definition,
      mapping.map((m) => ({ target: m.field, path: m.field })),
      payload,
    );
    if (mapped.errors.length > 0) {
      result.rejected.push({ row: rowNumber, message: mapped.errors[0]!.message });
      continue;
    }
    const key = `csv:${(await sha256Hex(canonicalJson({ type: input.caseType, intake: mapped.intake }))).slice(0, 40)}`;
    try {
      const created = await createCase(deps, {
        caseType: input.caseType,
        intake: mapped.intake,
        idempotencyKey: key,
      });
      if (created.created) result.created += 1;
      else result.duplicates += 1;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      result.rejected.push({ row: rowNumber, message: error.message });
    }
  }
  return result;
}
