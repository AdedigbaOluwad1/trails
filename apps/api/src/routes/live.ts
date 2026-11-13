import { Hono } from 'hono';
import { HttpError } from '../errors';
import { liveHub } from '../live/publish';
import type { HonoEnv } from '../types';

export const live = new Hono<HonoEnv>();

function sameOrigin(origin: string | undefined, url: string) {
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(url).host;
  } catch {
    return false;
  }
}

live.get('/live', (c) => {
  const scope = c.get('scope');
  if (!scope) throw new HttpError(403, 'forbidden', 'Live updates need a workspace session');
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
    throw new HttpError(426, 'upgrade_required', 'Open this address as a WebSocket');
  }
  if (c.env.AUTH_MODE !== 'dev' && !sameOrigin(c.req.header('origin'), c.req.url)) {
    throw new HttpError(403, 'forbidden', 'Live updates are only served to this site');
  }
  const hub = liveHub(scope.workspaceId);
  if (!hub) throw new HttpError(503, 'unavailable', 'Live updates are not available');
  return hub.fetch(c.req.raw);
});
