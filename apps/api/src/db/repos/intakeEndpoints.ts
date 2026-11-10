import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { intakeEndpoints } from '../schema';

export type IntakeEndpointRow = typeof intakeEndpoints.$inferSelect;
export type NewIntakeEndpoint = Omit<typeof intakeEndpoints.$inferInsert, 'workspaceId'>;

export async function insertIntakeEndpoint(db: Db, scope: Scope, row: NewIntakeEndpoint) {
  await db.insert(intakeEndpoints).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listIntakeEndpoints(db: Db, scope: Scope) {
  return db
    .select()
    .from(intakeEndpoints)
    .where(eq(intakeEndpoints.workspaceId, scope.workspaceId))
    .orderBy(asc(intakeEndpoints.name));
}

export async function getIntakeEndpointByName(db: Db, scope: Scope, name: string) {
  const rows = await db
    .select()
    .from(intakeEndpoints)
    .where(and(eq(intakeEndpoints.workspaceId, scope.workspaceId), eq(intakeEndpoints.name, name)))
    .limit(1);
  return rows[0];
}

export async function getIntakeEndpointByIdAcrossWorkspaces(db: Db, id: string) {
  const rows = await db.select().from(intakeEndpoints).where(eq(intakeEndpoints.id, id)).limit(1);
  return rows[0];
}
