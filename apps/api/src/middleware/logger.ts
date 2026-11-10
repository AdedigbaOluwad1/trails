import { createMiddleware } from 'hono/factory';
import type { HonoEnv } from '../types';

export const logger = createMiddleware<HonoEnv>(async (c, next) => {
  const started = Date.now();
  await next();
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'request',
      request_id: c.get('requestId'),
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      duration_ms: Date.now() - started,
    }),
  );
});
