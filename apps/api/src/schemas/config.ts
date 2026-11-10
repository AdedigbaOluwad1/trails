import { z } from '@hono/zod-openapi';
import { AI_PROFILE_KINDS } from '@trails/shared';
import { CONFIG_SCHEMAS } from '../config/keys';

export const configValuesSchema = z.object(CONFIG_SCHEMAS).openapi('ConfigValues');

export const configUpdateSchema = z
  .object(CONFIG_SCHEMAS)
  .partial()
  .strict()
  .openapi('ConfigUpdate');

export const aiProfileSchema = z
  .object({
    name: z.string(),
    label: z.string(),
    kind: z.enum(AI_PROFILE_KINDS),
    model: z.string(),
    endpoint: z.string(),
    active: z.boolean(),
  })
  .openapi('AiProfile');

export const aiProfileTestResultSchema = z
  .object({
    ok: z.boolean(),
    latency_ms: z.number().int(),
    model: z.string(),
    error: z.string().optional(),
  })
  .openapi('AiProfileTestResult');
