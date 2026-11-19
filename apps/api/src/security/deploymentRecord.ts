import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { appendEntry } from '../ledger/writer';
import { deploymentMode } from './egress';

const recorded = new Set<string>();

export async function recordDeploymentMode(db: Db, scope: Scope) {
  const mode = deploymentMode();
  if (mode !== 'sealed' || recorded.has(scope.workspaceId)) return;
  recorded.add(scope.workspaceId);
  try {
    await appendEntry(db, scope, {
      kind: 'system',
      input: { event: 'deployment_started' },
      output: { deployment_mode: mode },
    });
  } catch {
    recorded.delete(scope.workspaceId);
  }
}

export function resetDeploymentRecord() {
  recorded.clear();
}
