import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoEnv } from '../types';
import { caseContracts } from './cases';
import { configurationContracts } from './configuration';
import { platformContracts } from './platform';
import { workspaceContracts } from './workspace';

export const API_PREFIX = '/api/v1';

export const CONTRACTS = [
  ...configurationContracts,
  ...caseContracts,
  ...workspaceContracts,
  ...platformContracts,
];

export function registerContracts(app: OpenAPIHono<HonoEnv>) {
  for (const route of CONTRACTS) {
    app.openAPIRegistry.registerPath({ ...route, path: `${API_PREFIX}${route.path}` });
  }
}
