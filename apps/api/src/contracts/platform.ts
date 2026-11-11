import { z } from '@hono/zod-openapi';
import { operatorCaseViewSchema } from '../schemas/platform';
import { define } from './define';

const breakGlassCase = z.object({
  grant_id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'grant_id', in: 'path' }, example: 'bgg_01J9Z' }),
  case_id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'case_id', in: 'path' }, example: 'cas_01J9Z' }),
});

export const platformContracts = [
  define({
    id: 'readBreakGlassCase',
    method: 'get',
    path: '/platform/break-glass/{grant_id}/cases/{case_id}',
    tag: 'Platform',
    summary: 'Read one named case under an active grant. Each read is logged to the tenant',
    task: 'R06',
    permission: 'platform.tenants.manage',
    params: breakGlassCase,
    ok: operatorCaseViewSchema,
    errors: [404, 409],
  }),
];
