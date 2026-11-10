import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { buildCaseFile } from '../services/disputeView';

export const caseFileKey = (scope: Scope, disputeId: string) =>
  `${scope.workspaceId}/cases/${disputeId}/case-file.json`;

export async function writeCaseFile(
  bucket: R2Bucket | undefined,
  db: Db,
  scope: Scope,
  disputeId: string,
  options: { now?: number; aiProfilesJson?: string } = {},
): Promise<boolean> {
  if (!bucket) return false;
  const file = await buildCaseFile(
    db,
    scope,
    disputeId,
    options.now ?? Date.now(),
    options.aiProfilesJson,
  );
  if (!file) return false;
  await bucket.put(caseFileKey(scope, disputeId), JSON.stringify(file), {
    httpMetadata: { contentType: 'application/json' },
  });
  return true;
}
