import { createRoute } from '@hono/zod-openapi';
import { profileKind } from '../ai/profiles';
import { listAccessEvents } from '../db/repos/accessEvents';
import { listActionAudit, listInvestigationAudit } from '../db/repos/audit';
import { getCaseById } from '../db/repos/cases';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  actionAuditPageSchema,
  auditQuerySchema,
  investigationAuditPageSchema,
} from '../schemas/audit';
import { accessEventPageSchema } from '../schemas/team';
import { canViewSensitive } from '../services/caseView';
import { sessionPermissions } from '../services/session';
import { createRouter } from './router';

const failures = {
  400: COMMON_ERRORS[400],
  401: COMMON_ERRORS[401],
  403: errorResponse('Not allowed to view the audit log'),
  500: COMMON_ERRORS[500],
} as const;

const investigationsRoute = createRoute({
  method: 'get',
  path: '/audit/investigations',
  tags: ['Audit'],
  summary: 'List investigations, newest first',
  middleware: [requirePermission('audit.view')],
  request: { query: auditQuerySchema },
  responses: {
    200: {
      description: 'A page of investigations',
      content: { 'application/json': { schema: investigationAuditPageSchema } },
    },
    ...failures,
  },
});

const actionsRoute = createRoute({
  method: 'get',
  path: '/audit/actions',
  tags: ['Audit'],
  summary: 'List analyst actions, newest first',
  middleware: [requirePermission('audit.view')],
  request: { query: auditQuerySchema },
  responses: {
    200: {
      description: 'A page of analyst actions',
      content: { 'application/json': { schema: actionAuditPageSchema } },
    },
    ...failures,
  },
});

const accessRoute = createRoute({
  method: 'get',
  path: '/audit/access',
  tags: ['Audit'],
  summary: 'List access changes, newest first',
  middleware: [requirePermission('audit.view')],
  request: { query: auditQuerySchema },
  responses: {
    200: {
      description: 'A page of access changes',
      content: { 'application/json': { schema: accessEventPageSchema } },
    },
    ...failures,
  },
});

export const audit = createRouter()
  .openapi(investigationsRoute, async (c) => {
    const { page, pageSize } = c.req.valid('query');
    const result = await listInvestigationAudit(c.get('db'), c.get('scope'), page, pageSize);
    return c.json(
      {
        ...result,
        items: result.items.map((row) => ({
          id: row.id,
          case_id: row.caseId!,
          model: row.model,
          profile: row.profile,
          provider_kind: profileKind(c.env.AI_PROFILES, row.profile),
          steps_count: row.stepsCount,
          duration_ms: row.finishedAt === null ? null : row.finishedAt - row.startedAt,
          status: row.status,
          started_at: row.startedAt,
        })),
      },
      200,
    );
  })
  .openapi(actionsRoute, async (c) => {
    const { page, pageSize } = c.req.valid('query');
    const result = await listActionAudit(c.get('db'), c.get('scope'), page, pageSize);
    const hidden = new Set<string>();
    if (!canViewSensitive(sessionPermissions(c.get('user').role))) {
      for (const caseId of new Set(result.items.map((row) => row.caseId))) {
        if ((await getCaseById(c.get('db'), c.get('scope'), caseId))?.sensitive) hidden.add(caseId);
      }
    }
    return c.json(
      {
        ...result,
        items: result.items.map((row) => ({
          id: row.id,
          case_id: row.caseId,
          case_type: row.caseType,
          actor_email: row.actor,
          action: row.action,
          outcome: hidden.has(row.caseId) ? null : row.outcome,
          reason: hidden.has(row.caseId) ? null : row.reason,
          created_at: row.createdAt,
        })),
      },
      200,
    );
  })
  .openapi(accessRoute, async (c) => {
    const { page, pageSize } = c.req.valid('query');
    const result = await listAccessEvents(c.get('db'), c.get('scope'), page, pageSize);
    return c.json(
      {
        ...result,
        items: result.items.map((row) => ({
          id: row.id,
          actor_email: row.actorEmail,
          action: row.action,
          target_email: row.targetEmail,
          detail: row.detail,
          created_at: row.createdAt,
        })),
      },
      200,
    );
  });
