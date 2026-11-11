import { ID_PREFIXES } from '@trails/shared';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import {
  deleteWebhookDeliveries,
  deleteWebhookEndpoint,
  getWebhookEndpoint,
  getWebhookEndpointByName,
  insertWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  updateWebhookEndpoint,
  type WebhookDeliveryRow,
  type WebhookEndpointRow,
} from '../db/repos/webhooks';
import { HttpError } from '../errors';
import { appendEntry } from '../ledger/writer';
import { deriveWorkspaceKey, sealSecret, secretContext, SecretsError } from '../security/secrets';
import type { WEBHOOK_EVENTS } from '../schemas/settings';

type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookDeps {
  db: Db;
  scope: Scope;
  masterKey: string | undefined;
  actor: string;
  now?: () => number;
}

function parseEvents(json: string): WebhookEvent[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as WebhookEvent[]) : [];
  } catch {
    return [];
  }
}

function toEndpoint(row: WebhookEndpointRow, last: WebhookDeliveryRow | undefined) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    events: parseEvents(row.eventsJson),
    status: row.status,
    last_delivery_at: last ? (last.deliveredAt ?? last.updatedAt) : null,
    last_delivery_ok: last ? last.status === 'delivered' : null,
    created_at: row.createdAt,
  };
}

async function lastDelivery(db: Db, scope: Scope, endpointId: string) {
  return (await listWebhookDeliveries(db, scope, endpointId, 1))[0];
}

async function requireEndpoint(db: Db, scope: Scope, id: string) {
  const row = await getWebhookEndpoint(db, scope, id);
  if (!row) throw new HttpError(404, 'not_found', 'That endpoint does not exist.');
  return row;
}

export async function listWebhooks(db: Db, scope: Scope) {
  const rows = await listWebhookEndpoints(db, scope);
  const items = await Promise.all(
    rows.map(async (row) => toEndpoint(row, await lastDelivery(db, scope, row.id))),
  );
  return { items };
}

export async function createWebhook(
  deps: WebhookDeps,
  body: { name: string; url: string; events: WebhookEvent[] },
) {
  const { db, scope } = deps;
  if (await getWebhookEndpointByName(db, scope, body.name)) {
    throw new HttpError(409, 'duplicate', 'An endpoint with that name already exists.', {
      field: 'name',
    });
  }
  const now = (deps.now ?? Date.now)();
  const id = newId(ID_PREFIXES.webhookEndpoint, now);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  let sealed;
  try {
    const key = await deriveWorkspaceKey(deps.masterKey, scope.workspaceId);
    sealed = await sealSecret(key, secret, secretContext(scope.workspaceId, id));
  } catch (error) {
    if (error instanceof SecretsError) {
      throw new HttpError(
        error.code === 'not_configured' ? 503 : 500,
        error.code === 'not_configured' ? 'secrets_not_configured' : 'secret_unreadable',
        'Secret storage is not configured on this deployment.',
      );
    }
    throw error;
  }
  const row: WebhookEndpointRow = {
    id,
    workspaceId: scope.workspaceId,
    name: body.name,
    url: body.url,
    eventsJson: JSON.stringify(body.events),
    secretCiphertext: sealed.ciphertext,
    secretIv: sealed.iv,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
  try {
    await insertWebhookEndpoint(db, scope, row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'duplicate', 'An endpoint with that name already exists.');
    }
    throw error;
  }
  await appendEntry(
    db,
    scope,
    {
      kind: 'config_change',
      input: { actor: deps.actor, change: 'webhook_created', endpoint_id: id },
      output: { name: body.name, url: body.url, events: body.events },
    },
    { now: deps.now },
  );
  return { endpoint: toEndpoint(row, undefined), signing_secret: secret };
}

export async function updateWebhook(
  deps: WebhookDeps,
  id: string,
  body: { events?: WebhookEvent[]; status?: 'active' | 'disabled' },
) {
  const { db, scope } = deps;
  const before = await requireEndpoint(db, scope, id);
  const now = (deps.now ?? Date.now)();
  await updateWebhookEndpoint(db, scope, id, {
    ...(body.events ? { eventsJson: JSON.stringify(body.events) } : {}),
    ...(body.status ? { status: body.status } : {}),
    updatedAt: now,
  });
  const after = await requireEndpoint(db, scope, id);
  await appendEntry(
    db,
    scope,
    {
      kind: 'config_change',
      input: { actor: deps.actor, change: 'webhook_updated', endpoint_id: id },
      output: {
        before: { events: parseEvents(before.eventsJson), status: before.status },
        after: { events: parseEvents(after.eventsJson), status: after.status },
      },
    },
    { now: deps.now },
  );
  return toEndpoint(after, await lastDelivery(db, scope, id));
}

export async function deleteWebhook(deps: WebhookDeps, id: string) {
  const { db, scope } = deps;
  const row = await requireEndpoint(db, scope, id);
  await runAtomically(db, [
    deleteWebhookDeliveries(db, scope, id),
    deleteWebhookEndpoint(db, scope, id),
  ]);
  await appendEntry(
    db,
    scope,
    {
      kind: 'config_change',
      input: { actor: deps.actor, change: 'webhook_deleted', endpoint_id: id },
      output: { name: row.name, url: row.url },
    },
    { now: deps.now },
  );
}

export async function listDeliveries(db: Db, scope: Scope, id: string) {
  await requireEndpoint(db, scope, id);
  const rows = await listWebhookDeliveries(db, scope, id);
  return {
    items: rows.map((row) => ({
      id: row.id,
      event_id: row.eventId,
      event: row.eventType as WebhookEvent,
      attempt: Math.max(1, row.attempts),
      status: row.lastStatusCode,
      ok: row.status === 'delivered',
      created_at: row.createdAt,
    })),
  };
}
