import { DEMO_WORKSPACE_ID } from '@trails/shared';

export interface Scope {
  workspaceId: string;
}

export const DEMO_SCOPE: Scope = { workspaceId: DEMO_WORKSPACE_ID };

export function scopeFor(workspaceId: string): Scope {
  return { workspaceId };
}
