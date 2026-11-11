import type { Db } from '../db/client';
import { getWorkspaceById } from '../db/repos/platform';
import { HttpError } from '../errors';

export async function assertWorkspaceActive(db: Db, workspaceId: string) {
  const workspace = await getWorkspaceById(db, workspaceId);
  if (workspace?.status === 'suspended') {
    throw new HttpError(
      403,
      'workspace_suspended',
      'This workspace is suspended. Contact the platform team.',
    );
  }
}
