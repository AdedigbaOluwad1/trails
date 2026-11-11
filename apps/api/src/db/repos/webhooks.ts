import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { webhookDeliveries, webhookEndpoints } from '../schema';

export type WebhookEndpointRow = typeof webhookEndpoints.$inferSelect;
export type NewWebhookEndpoint = Omit<typeof webhookEndpoints.$inferInsert, 'workspaceId'>;
export type WebhookEndpointPatch = Partial<
  Pick<WebhookEndpointRow, 'eventsJson' | 'status' | 'updatedAt'>
>;
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect;

export async function listWebhookEndpoints(db: Db, scope: Scope) {
  return db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.workspaceId, scope.workspaceId))
    .orderBy(asc(webhookEndpoints.name));
}

export async function getWebhookEndpoint(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.workspaceId, scope.workspaceId), eq(webhookEndpoints.id, id)))
    .limit(1);
  return rows[0];
}

export async function getWebhookEndpointByName(db: Db, scope: Scope, name: string) {
  const rows = await db
    .select()
    .from(webhookEndpoints)
    .where(
      and(eq(webhookEndpoints.workspaceId, scope.workspaceId), eq(webhookEndpoints.name, name)),
    )
    .limit(1);
  return rows[0];
}

export async function insertWebhookEndpoint(db: Db, scope: Scope, row: NewWebhookEndpoint) {
  await db.insert(webhookEndpoints).values({ ...row, workspaceId: scope.workspaceId });
}

export async function updateWebhookEndpoint(
  db: Db,
  scope: Scope,
  id: string,
  patch: WebhookEndpointPatch,
) {
  await db
    .update(webhookEndpoints)
    .set(patch)
    .where(and(eq(webhookEndpoints.workspaceId, scope.workspaceId), eq(webhookEndpoints.id, id)));
}

export function deleteWebhookDeliveries(db: Db, scope: Scope, endpointId: string) {
  return db
    .delete(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.workspaceId, scope.workspaceId),
        eq(webhookDeliveries.endpointId, endpointId),
      ),
    );
}

export function deleteWebhookEndpoint(db: Db, scope: Scope, id: string) {
  return db
    .delete(webhookEndpoints)
    .where(and(eq(webhookEndpoints.workspaceId, scope.workspaceId), eq(webhookEndpoints.id, id)));
}

export async function listWebhookDeliveries(db: Db, scope: Scope, endpointId: string, limit = 50) {
  return db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.workspaceId, scope.workspaceId),
        eq(webhookDeliveries.endpointId, endpointId),
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
    .limit(limit);
}
