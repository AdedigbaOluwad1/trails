import { and, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { webhookDeliveries, webhookEndpoints } from '../schema';

export type NewWebhookDelivery = Omit<typeof webhookDeliveries.$inferInsert, 'workspaceId'>;
export type WebhookDeliveryPatch = Partial<
  Pick<
    typeof webhookDeliveries.$inferInsert,
    'status' | 'attempts' | 'lastStatusCode' | 'lastError' | 'updatedAt' | 'deliveredAt'
  >
>;

export async function listActiveEndpoints(db: Db, scope: Scope) {
  return db
    .select()
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.workspaceId, scope.workspaceId),
        eq(webhookEndpoints.status, 'active'),
      ),
    );
}

export async function insertDelivery(db: Db, scope: Scope, row: NewWebhookDelivery) {
  await db.insert(webhookDeliveries).values({ ...row, workspaceId: scope.workspaceId });
}

export async function updateDelivery(
  db: Db,
  scope: Scope,
  id: string,
  patch: WebhookDeliveryPatch,
) {
  await db
    .update(webhookDeliveries)
    .set(patch)
    .where(and(eq(webhookDeliveries.workspaceId, scope.workspaceId), eq(webhookDeliveries.id, id)));
}
