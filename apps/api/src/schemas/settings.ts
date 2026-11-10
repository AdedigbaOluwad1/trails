import { z } from '@hono/zod-openapi';
import { WEBHOOK_STATUSES } from '@trails/shared';
import { epochMs, minorUnits, reasonText, snakeKey } from './primitives';

export const SAFETY_SWITCHES = [
  'auto_resolve_enabled',
  'auto_execute_enabled',
  'shadow_mode',
  'kill_switch',
] as const;

export const WEBHOOK_EVENTS = [
  'case.decided',
  'case.escalated',
  'case.resolved',
  'action.proposed',
  'action.approved',
  'action.sent',
  'ledger.sealed',
] as const;

export const safetySwitchSchema = z.enum(SAFETY_SWITCHES).openapi('SafetySwitch');

export const pendingSafetyChangeSchema = z
  .object({
    id: z.string(),
    switch: safetySwitchSchema,
    value: z.boolean(),
    proposed_by: z.string(),
    proposed_at: epochMs,
  })
  .openapi('PendingSafetyChange');

export const safetySettingsSchema = z
  .object({
    auto_resolve_enabled: z.boolean(),
    auto_execute_enabled: z.boolean(),
    shadow_mode: z.boolean(),
    kill_switch: z.boolean(),
    daily_amount_cap_minor: minorUnits.nullable(),
    daily_action_limit: z.number().int().positive().nullable(),
    admin_count: z.number().int().positive(),
    pending_changes: z.array(pendingSafetyChangeSchema),
    updated_at: epochMs,
  })
  .openapi('SafetySettings');

export const updateSafetyBodySchema = z
  .object({
    shadow_mode: z.boolean().optional(),
    kill_switch: z.boolean().optional(),
    daily_amount_cap_minor: minorUnits.nullable().optional(),
    daily_action_limit: z.number().int().positive().nullable().optional(),
  })
  .strict()
  .openapi('UpdateSafetyBody');

export const proposeSafetyChangeBodySchema = z
  .object({ switch: safetySwitchSchema, value: z.boolean(), reason: reasonText })
  .openapi('ProposeSafetyChangeBody');

export const apiKeySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    key_prefix: z.string(),
    created_by: z.string(),
    created_at: epochMs,
    last_used_at: epochMs.nullable(),
    revoked_at: epochMs.nullable(),
  })
  .openapi('ApiKey');

export const createApiKeyBodySchema = z
  .object({ name: z.string().trim().min(2).max(80) })
  .openapi('CreateApiKeyBody');

export const createdApiKeySchema = z
  .object({ key: apiKeySchema, secret: z.string().openapi({ example: 'trk_live_...' }) })
  .openapi('CreatedApiKey');

export const webhookEndpointSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    url: z.url(),
    events: z.array(z.enum(WEBHOOK_EVENTS)),
    status: z.enum(WEBHOOK_STATUSES),
    last_delivery_at: epochMs.nullable(),
    last_delivery_ok: z.boolean().nullable(),
    created_at: epochMs,
  })
  .openapi('WebhookEndpoint');

export const createWebhookBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    url: z.url().refine((value) => value.startsWith('https://'), 'Use an https URL.'),
    events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
  })
  .openapi('CreateWebhookBody');

export const updateWebhookBodySchema = z
  .object({
    events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
    status: z.enum(WEBHOOK_STATUSES).optional(),
  })
  .strict()
  .openapi('UpdateWebhookBody');

export const createdWebhookSchema = z
  .object({ endpoint: webhookEndpointSchema, signing_secret: z.string() })
  .openapi('CreatedWebhook');

export const webhookDeliverySchema = z
  .object({
    id: z.string(),
    event_id: z.string(),
    event: z.enum(WEBHOOK_EVENTS),
    attempt: z.number().int().positive(),
    status: z.number().int().nullable(),
    ok: z.boolean(),
    created_at: epochMs,
  })
  .openapi('WebhookDelivery');

export const breakGlassGrantSchema = z
  .object({
    id: z.string(),
    operator_email: z.string(),
    case_ids: z.array(z.string()),
    reason: z.string(),
    requested_by: z.string(),
    confirmed_by: z.string().nullable(),
    starts_at: epochMs,
    expires_at: epochMs,
    revoked_at: epochMs.nullable(),
    status: z.enum(['pending', 'active', 'expired', 'revoked']),
    reads: z.number().int().nonnegative(),
  })
  .openapi('BreakGlassGrant');

export const createBreakGlassBodySchema = z
  .object({
    operator_email: z.email(),
    case_ids: z.array(z.string().min(1)).min(1).max(20),
    reason: reasonText,
    duration_minutes: z.number().int().min(5).max(240),
  })
  .openapi('CreateBreakGlassBody');

export const modelProfileSelectionSchema = z
  .object({ active_profile: snakeKey })
  .openapi('ModelProfileSelection');
