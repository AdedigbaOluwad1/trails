import { ID_PREFIXES } from '@trails/shared';
import { newId } from '../db/ids';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import {
  countToolVersionsReferencing,
  countToolsUsingConnection,
  deleteConnectionRow,
  getConnectionById,
  getConnectionByName,
  insertConnection,
  listConnections,
  updateConnection,
  type ConnectionRow,
} from '../db/repos/connections';
import { HttpError } from '../errors';
import { credentialHeaders } from '../security/credentials';
import { checkEgress, EgressError, normaliseHost } from '../security/egress';
import {
  deriveWorkspaceKey,
  openSecret,
  sealSecret,
  secretContext,
  SecretsError,
} from '../security/secrets';

export interface ConnectionServiceDeps {
  db: Db;
  scope: Scope;
  masterKey: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}

export interface CreateConnectionInput {
  name: string;
  base_url: string;
  allowed_hosts: string[];
  auth_type: ConnectionRow['authType'];
  auth_header_name?: string;
  secret?: string;
  test_path?: string;
}

const TEST_TIMEOUT_MS = 5000;

function testUrl(row: ConnectionRow) {
  if (!row.testPath) return row.baseUrl;
  const base = new URL(row.baseUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  return `${base.origin}${basePath}${row.testPath}`;
}

function parseHosts(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((h): h is string => typeof h === 'string') : [];
  } catch {
    return [];
  }
}

export async function toConnection(deps: ConnectionServiceDeps, row: ConnectionRow) {
  return {
    id: row.id,
    name: row.name,
    base_url: row.baseUrl,
    allowed_hosts: parseHosts(row.allowedHostsJson),
    auth_type: row.authType,
    auth_header_name: row.authHeaderName,
    test_path: row.testPath,
    has_secret: row.secretCiphertext !== null,
    secret_updated_at: row.secretUpdatedAt,
    tools_using: await countToolsUsingConnection(deps.db, deps.scope, row.name),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

function translate(error: unknown): never {
  if (error instanceof SecretsError) {
    throw new HttpError(
      error.code === 'not_configured' ? 503 : 500,
      error.code === 'not_configured' ? 'secrets_not_configured' : 'secret_unreadable',
      error.code === 'not_configured'
        ? 'Secret storage is not configured on this deployment.'
        : 'The stored secret could not be read. Set it again.',
    );
  }
  if (error instanceof EgressError) {
    throw new HttpError(400, 'host_not_allowed', error.message, { reason: error.reason });
  }
  throw error;
}

function assertBaseUrlAllowed(baseUrl: string, hosts: string[]) {
  try {
    checkEgress(baseUrl, hosts);
  } catch (error) {
    translate(error);
  }
}

async function loadOrThrow(deps: ConnectionServiceDeps, id: string) {
  const row = await getConnectionById(deps.db, deps.scope, id);
  if (!row) throw new HttpError(404, 'not_found', 'That connection does not exist.');
  return row;
}

async function seal(deps: ConnectionServiceDeps, connectionId: string, secret: string) {
  try {
    const key = await deriveWorkspaceKey(deps.masterKey, deps.scope.workspaceId);
    return await sealSecret(key, secret, secretContext(deps.scope.workspaceId, connectionId));
  } catch (error) {
    return translate(error);
  }
}

export async function listAllConnections(deps: ConnectionServiceDeps) {
  const rows = await listConnections(deps.db, deps.scope);
  return Promise.all(rows.map((row) => toConnection(deps, row)));
}

export async function getOneConnection(deps: ConnectionServiceDeps, id: string) {
  return toConnection(deps, await loadOrThrow(deps, id));
}

export async function createConnection(deps: ConnectionServiceDeps, input: CreateConnectionInput) {
  const hosts = [...new Set(input.allowed_hosts.map(normaliseHost))];
  assertBaseUrlAllowed(input.base_url, hosts);
  if (await getConnectionByName(deps.db, deps.scope, input.name)) {
    throw new HttpError(409, 'duplicate', 'A connection with that name already exists.', {
      field: 'name',
    });
  }
  const now = (deps.now ?? Date.now)();
  const id = newId(ID_PREFIXES.connection, now);
  const sealed = input.secret ? await seal(deps, id, input.secret) : null;
  await insertConnection(deps.db, deps.scope, {
    id,
    name: input.name,
    baseUrl: input.base_url,
    allowedHostsJson: JSON.stringify(hosts),
    authType: input.auth_type,
    authHeaderName: input.auth_header_name ?? null,
    testPath: input.test_path ?? null,
    secretCiphertext: sealed?.ciphertext ?? null,
    secretIv: sealed?.iv ?? null,
    secretUpdatedAt: sealed ? now : null,
    createdAt: now,
    updatedAt: now,
  });
  return getOneConnection(deps, id);
}

export async function patchConnection(
  deps: ConnectionServiceDeps,
  id: string,
  body: {
    name?: string;
    base_url?: string;
    allowed_hosts?: string[];
    auth_header_name?: string;
    test_path?: string | null;
  },
) {
  const row = await loadOrThrow(deps, id);
  const hosts = body.allowed_hosts
    ? [...new Set(body.allowed_hosts.map(normaliseHost))]
    : parseHosts(row.allowedHostsJson);
  const baseUrl = body.base_url ?? row.baseUrl;
  assertBaseUrlAllowed(baseUrl, hosts);
  const renaming = body.name !== undefined && body.name !== row.name;
  if (renaming) {
    if (await countToolVersionsReferencing(deps.db, deps.scope, row.name)) {
      throw new HttpError(
        409,
        'in_use',
        'Tools refer to this connection by name, so it cannot be renamed.',
        { field: 'name' },
      );
    }
    if (await getConnectionByName(deps.db, deps.scope, body.name as string)) {
      throw new HttpError(409, 'duplicate', 'A connection with that name already exists.', {
        field: 'name',
      });
    }
  }
  await updateConnection(deps.db, deps.scope, id, {
    name: renaming ? (body.name as string) : row.name,
    baseUrl,
    allowedHostsJson: JSON.stringify(hosts),
    authHeaderName: body.auth_header_name ?? row.authHeaderName,
    testPath: body.test_path === undefined ? row.testPath : body.test_path,
    updatedAt: (deps.now ?? Date.now)(),
  });
  return getOneConnection(deps, id);
}

export async function removeConnection(deps: ConnectionServiceDeps, id: string) {
  const row = await loadOrThrow(deps, id);
  if (await countToolVersionsReferencing(deps.db, deps.scope, row.name)) {
    throw new HttpError(
      409,
      'in_use',
      'Tools refer to this connection, so it cannot be deleted. Point them at another connection first.',
    );
  }
  await deleteConnectionRow(deps.db, deps.scope, id);
}

export async function replaceSecret(deps: ConnectionServiceDeps, id: string, secret: string) {
  const row = await loadOrThrow(deps, id);
  if (row.authType === 'none') {
    throw new HttpError(409, 'no_auth', 'This connection does not use a credential.');
  }
  const sealed = await seal(deps, id, secret);
  const now = (deps.now ?? Date.now)();
  await updateConnection(deps.db, deps.scope, id, {
    secretCiphertext: sealed.ciphertext,
    secretIv: sealed.iv,
    secretUpdatedAt: now,
    updatedAt: now,
  });
}

export async function readCredential(deps: ConnectionServiceDeps, row: ConnectionRow) {
  if (row.secretCiphertext === null || row.secretIv === null) return null;
  try {
    const key = await deriveWorkspaceKey(deps.masterKey, deps.scope.workspaceId);
    return await openSecret(
      key,
      { ciphertext: row.secretCiphertext, iv: row.secretIv },
      secretContext(deps.scope.workspaceId, row.id),
    );
  } catch (error) {
    return translate(error);
  }
}

export async function testConnection(deps: ConnectionServiceDeps, id: string) {
  const row = await loadOrThrow(deps, id);
  const hosts = parseHosts(row.allowedHostsJson);
  let url: URL;
  try {
    url = checkEgress(testUrl(row), hosts);
  } catch (error) {
    return translate(error);
  }
  const secret = await readCredential(deps, row);
  const started = Date.now();
  try {
    const response = await (deps.fetch ?? fetch)(url, {
      method: 'GET',
      redirect: 'manual',
      headers: credentialHeaders(row.authType, secret, row.authHeaderName),
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    await response.body?.cancel();
    const rejected = response.status === 401 || response.status === 403;
    const failed = rejected || response.status >= 500;
    return {
      ok: !failed,
      status: response.status,
      latency_ms: Date.now() - started,
      error: rejected
        ? 'The host rejected the stored credential.'
        : failed
          ? `The host answered with ${response.status}.`
          : null,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      latency_ms: Date.now() - started,
      error:
        error instanceof Error && error.name === 'TimeoutError'
          ? 'Timed out.'
          : 'Could not reach the host.',
    };
  }
}
