import { define } from '../contracts/define';
import { requireWorkspacePermission } from '../middleware/auth';
import { workspaceMetricsSchema } from '../schemas/platform';
import { getWorkspaceMetrics } from '../services/workspaceMetrics';
import { createRouter } from './router';

const route = define({
  id: 'getWorkspaceMetrics',
  method: 'get',
  path: '/metrics/workspace',
  tag: 'Session',
  summary: 'Aggregate counts for the signed-in workspace',
  task: 'R04',
  permission: 'workspace.metrics.view',
  middleware: [requireWorkspacePermission('workspace.metrics.view')],
  ok: workspaceMetricsSchema,
});

export const workspaceMetrics = createRouter().openapi(route, async (c) =>
  c.json(await getWorkspaceMetrics(c.get('db'), c.get('scope'), Date.now()), 200),
);
