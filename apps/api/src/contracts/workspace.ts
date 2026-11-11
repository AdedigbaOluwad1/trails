import { workspaceMetricsSchema } from '../schemas/platform';
import { define } from './define';

export const workspaceContracts = [
  define({
    id: 'getWorkspaceMetrics',
    method: 'get',
    path: '/metrics/workspace',
    tag: 'Session',
    summary: 'Aggregate counts for the signed-in workspace',
    task: 'R04',
    permission: 'workspace.metrics.view',
    ok: workspaceMetricsSchema,
  }),
];
