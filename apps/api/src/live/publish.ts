import type { Scope } from '../db/scope';
import type { LiveHub } from './hub';
import type { Notice } from './protocol';

let hubs: DurableObjectNamespace<LiveHub> | undefined;

export function configureLive(env: { LIVE?: DurableObjectNamespace<LiveHub> }) {
  hubs = env.LIVE;
}

export function liveHub(workspaceId: string) {
  return hubs?.get(hubs.idFromName(workspaceId));
}

export async function publishLive(scope: Scope, notices: Notice[]): Promise<void> {
  if (!hubs || notices.length === 0) return;
  try {
    await liveHub(scope.workspaceId)?.publish(notices);
  } catch {
    console.error(JSON.stringify({ level: 'error', msg: 'live_publish_failed' }));
  }
}
