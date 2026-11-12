import { z } from '@hono/zod-openapi';
import { AI_PROFILE_KINDS, INVESTIGATION_STATUSES } from '@trails/shared';
import { pageOf } from './common';

export const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const investigationAuditSchema = z
  .object({
    id: z.string(),
    case_id: z.string(),
    model: z.string(),
    profile: z.string(),
    provider_kind: z.enum(AI_PROFILE_KINDS).nullable(),
    steps_count: z.number().int(),
    duration_ms: z.number().int().nullable(),
    status: z.enum(INVESTIGATION_STATUSES),
    started_at: z.number().int(),
  })
  .openapi('InvestigationAuditRow');

export const actionAuditSchema = z
  .object({
    id: z.string(),
    case_id: z.string(),
    case_type: z.string().nullable(),
    actor_email: z.string(),
    action: z.string(),
    outcome: z.string().nullable(),
    reason: z.string().nullable(),
    created_at: z.number().int(),
  })
  .openapi('AnalystActionAuditRow');

export const investigationAuditPageSchema = pageOf(
  investigationAuditSchema,
  'InvestigationAuditPage',
);
export const actionAuditPageSchema = pageOf(actionAuditSchema, 'AnalystActionAuditPage');
