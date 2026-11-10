import type { Db } from '../db/client';
import { buildCaseFile } from '../services/disputeView';

export const caseFileKey = (disputeId: string) => `cases/${disputeId}/case-file.json`;

export async function writeCaseFile(
  bucket: R2Bucket | undefined,
  db: Db,
  disputeId: string,
  options: { now?: number; aiProfilesJson?: string } = {},
): Promise<boolean> {
  if (!bucket) return false;
  const file = await buildCaseFile(
    db,
    disputeId,
    options.now ?? Date.now(),
    options.aiProfilesJson,
  );
  if (!file) return false;
  await bucket.put(caseFileKey(disputeId), JSON.stringify(file), {
    httpMetadata: { contentType: 'application/json' },
  });
  return true;
}
