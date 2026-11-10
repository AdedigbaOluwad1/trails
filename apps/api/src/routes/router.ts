import { OpenAPIHono } from '@hono/zod-openapi';
import { validationHook } from '../errors';
import type { HonoEnv } from '../types';

export function createRouter() {
  return new OpenAPIHono<HonoEnv>({ defaultHook: validationHook });
}
