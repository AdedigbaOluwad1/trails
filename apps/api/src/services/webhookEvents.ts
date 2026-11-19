import { ID_PREFIXES } from '@trails/shared';
import { deliverSigned } from '../actions/delivery';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import { getCaseById } from '../db/repos/cases';
import { insertDelivery, listActiveEndpoints, updateDelivery } from '../db/repos/webhookDeliveries';
import { canonicalJson } from '../ledger/canonical';
import { deriveWorkspaceKey, openSecret, secretContext } from '../security/secrets';

export interface EventDeps {
  db: Db;
  scope: Scope;
  masterKey?: string;
  fetch?: typeof fetch;
  now?: () => number;
  maxAttempts?: number;
}

export interface OutboundEvent {
  type: string;
  caseId?: string | null;
  data: Record<string, unknown>;
}

function subscribed(eventsJson: string, type: string) {
  try {
    const events: unknown = JSON.parse(eventsJson);
    return Array.isArray(events) && events.includes(type);
  } catch {
    return false;
  }
}

export interface EmitResult {
  attempted: number;
  delivered: number;
  eventIds: string[];
}

export const NEUTRAL_EVENT_DATA = { status: 'under_review' } as const;

async function outwardEvent(deps: EventDeps, event: OutboundEvent): Promise<OutboundEvent> {
  if (!event.caseId) return event;
  const row = await getCaseById(deps.db, deps.scope, event.caseId);
  return row?.sensitive ? { ...event, data: { ...NEUTRAL_EVENT_DATA } } : event;
}

export async function emitEvent(deps: EventDeps, event: OutboundEvent): Promise<EmitResult> {
  const result: EmitResult = { attempted: 0, delivered: 0, eventIds: [] };
  try {
    const endpoints = (await listActiveEndpoints(deps.db, deps.scope)).filter((e) =>
      subscribed(e.eventsJson, event.type),
    );
    const outward = endpoints.length > 0 ? await outwardEvent(deps, event) : event;
    for (const endpoint of endpoints) {
      const outcome = await deliverTo(deps, endpoint, outward);
      result.attempted += 1;
      if (outcome.delivered) result.delivered += 1;
      result.eventIds.push(outcome.eventId);
    }
  } catch {
    console.error(JSON.stringify({ level: 'error', msg: 'webhook_emit_failed', type: event.type }));
  }
  return result;
}

async function deliverTo(
  deps: EventDeps,
  endpoint: Awaited<ReturnType<typeof listActiveEndpoints>>[number],
  event: OutboundEvent,
): Promise<{ delivered: boolean; eventId: string }> {
  const now = deps.now ?? Date.now;
  const id = newId(ID_PREFIXES.webhookDelivery, now());
  const eventId = newId(ID_PREFIXES.webhookDelivery, now());
  const payload = { case_id: event.caseId ?? null, ...event.data };
  await insertDelivery(deps.db, deps.scope, {
    id,
    endpointId: endpoint.id,
    eventId,
    eventType: event.type,
    payloadJson: canonicalJson(payload),
    status: 'pending',
    attempts: 0,
    createdAt: now(),
    updatedAt: now(),
  });
  let secret: string;
  try {
    const key = await deriveWorkspaceKey(deps.masterKey, deps.scope.workspaceId);
    secret = await openSecret(
      key,
      { ciphertext: endpoint.secretCiphertext, iv: endpoint.secretIv },
      secretContext(deps.scope.workspaceId, endpoint.id),
    );
  } catch {
    await updateDelivery(deps.db, deps.scope, id, {
      status: 'failed',
      lastError: 'secret_unavailable',
      updatedAt: now(),
    });
    return { delivered: false, eventId };
  }
  const attempts = deps.maxAttempts ?? 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const result = await deliverSigned({
      url: endpoint.url,
      secret,
      eventId,
      eventType: event.type,
      body: payload,
      fetch: deps.fetch ?? fetch,
    });
    const done = result.ok || attempt === attempts;
    await updateDelivery(deps.db, deps.scope, id, {
      status: result.ok ? 'delivered' : done ? 'failed' : 'pending',
      attempts: attempt,
      lastStatusCode: result.status,
      lastError: result.error,
      updatedAt: now(),
      ...(result.ok ? { deliveredAt: now() } : {}),
    });
    if (done) return { delivered: result.ok, eventId };
  }
  return { delivered: false, eventId };
}
