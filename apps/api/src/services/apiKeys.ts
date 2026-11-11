import { ID_PREFIXES } from '@trails/shared';
import { sha256Hex } from '../ledger/canonical';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { scopeFor, type Scope } from '../db/scope';
import {
  findActiveApiKeyByHashAcrossWorkspaces,
  getApiKeyById,
  insertApiKey,
  listApiKeys,
  revokeApiKey,
  touchApiKey,
  type ApiKeyRow,
  type NewApiKey,
} from '../db/repos/apiKeys';
import { HttpError } from '../errors';

export const API_KEY_PREFIX = 'trk_live_';
const TOUCH_INTERVAL_MS = 60_000;

export interface ApiKeyDeps {
  db: Db;
  scope: Scope;
  actor: string;
  now?: () => number;
}

export function toApiKey(row: ApiKeyRow) {
  return {
    id: row.id,
    name: row.name,
    key_prefix: row.keyPrefix,
    created_by: row.createdBy,
    created_at: row.createdAt,
    last_used_at: row.lastUsedAt,
    revoked_at: row.revokedAt,
  };
}

function generateSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const body = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${API_KEY_PREFIX}${body}`;
}

export async function listAllApiKeys(deps: ApiKeyDeps) {
  return (await listApiKeys(deps.db, deps.scope)).map(toApiKey);
}

export async function createApiKey(deps: ApiKeyDeps, name: string) {
  const now = (deps.now ?? Date.now)();
  const secret = generateSecret();
  const row: NewApiKey = {
    id: newId(ID_PREFIXES.apiKey, now),
    name,
    keyPrefix: secret.slice(0, API_KEY_PREFIX.length + 6),
    keyHash: await sha256Hex(secret),
    createdBy: deps.actor,
    createdAt: now,
    lastUsedAt: null,
    revokedAt: null,
  };
  await insertApiKey(deps.db, deps.scope, row);
  return { key: toApiKey({ ...row, workspaceId: deps.scope.workspaceId } as ApiKeyRow), secret };
}

export async function revokeKey(deps: ApiKeyDeps, id: string) {
  const row = await getApiKeyById(deps.db, deps.scope, id);
  if (!row) throw new HttpError(404, 'not_found', 'That API key does not exist.');
  if (row.revokedAt === null) await revokeApiKey(deps.db, deps.scope, id, (deps.now ?? Date.now)());
}

export interface ApiKeyPrincipal {
  keyId: string;
  workspaceId: string;
}

export async function authenticateApiKey(
  db: Db,
  rawKey: string,
  now: number,
): Promise<ApiKeyPrincipal | null> {
  if (!rawKey.startsWith(API_KEY_PREFIX) || rawKey.length > 200) return null;
  const row = await findActiveApiKeyByHashAcrossWorkspaces(db, await sha256Hex(rawKey));
  if (!row) return null;
  if (row.lastUsedAt === null || now - row.lastUsedAt > TOUCH_INTERVAL_MS) {
    await touchApiKey(db, scopeFor(row.workspaceId), row.id, now);
  }
  return { keyId: row.id, workspaceId: row.workspaceId };
}
