import { z } from '@hono/zod-openapi';
import { RESOLUTION_ACTIONS } from '@trails/shared';

const message = z.string().trim().min(20).max(800);
const reason = z.string().trim().min(10).max(500);

export const approveBodySchema = z.object({ message: message.optional() }).openapi('ApproveBody');

export const overrideBodySchema = z
  .object({
    action: z.enum(RESOLUTION_ACTIONS),
    reason,
    message: message.optional(),
  })
  .openapi('OverrideBody');

export const escalateBodySchema = z.object({ reason }).openapi('EscalateBody');

export const messageBodySchema = z.object({ message }).openapi('MessageBody');
