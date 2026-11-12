import type { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { define, itemsOf, type ContractSpec } from '../contracts/define';
import { HttpError } from '../errors';
import { requireWorkspacePermission } from '../middleware/auth';
import { parseProfiles } from '../ai/profiles';
import { appendEntry } from '../ledger/writer';
import { idPathParam } from '../schemas/primitives';
import {
  breakGlassGrantSchema,
  createBreakGlassBodySchema,
  createWebhookBodySchema,
  createdWebhookSchema,
  modelProfileSelectionSchema,
  pendingSafetyChangeSchema,
  proposeSafetyChangeBodySchema,
  safetySettingsSchema,
  updateSafetyBodySchema,
  updateWebhookBodySchema,
  webhookDeliverySchema,
  webhookEndpointSchema,
} from '../schemas/settings';
import { createGrant, listGrants, revokeGrant } from '../services/breakGlass';
import {
  cancelSafetyChange,
  confirmSafetyChange,
  getSafetySettings,
  proposeSafetyChange,
  updateSafetySettings,
} from '../services/safety';
import {
  createWebhook,
  deleteWebhook,
  listDeliveries,
  listWebhooks,
  updateWebhook,
} from '../services/webhooks';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

type Guarded = Omit<ContractSpec, 'middleware' | 'permission'> & {
  permission: Exclude<ContractSpec['permission'], 'authenticated' | 'api_key' | 'signed_webhook'>;
};

const guarded = (spec: Guarded) =>
  define({ ...spec, middleware: [requireWorkspacePermission(spec.permission)] });

const validated = <S extends z.ZodType>(
  c: Context<HonoEnv>,
  target: 'json' | 'param',
): z.infer<S> =>
  (c.req as unknown as { valid: (t: string) => unknown }).valid(target) as z.infer<S>;

const idParam = (c: Context<HonoEnv>) => validated<ReturnType<typeof idPathParam>>(c, 'param').id;

const actorDeps = (c: Context<HonoEnv>) => ({
  db: c.get('db'),
  scope: c.get('scope'),
  actor: c.get('user').email,
});

const webhookDeps = (c: Context<HonoEnv>) => ({
  ...actorDeps(c),
  masterKey: c.env.SECRETS_MASTER_KEY,
});

const getSafetyRoute = guarded({
  id: 'getSafetySettings',
  method: 'get',
  path: '/settings/safety',
  tag: 'Settings',
  summary: 'Shadow mode, auto-resolve, auto-execution, caps and the kill switch',
  task: 'R07',
  permission: 'safety.manage',
  ok: safetySettingsSchema,
});

const updateSafetyRoute = guarded({
  id: 'updateSafetySettings',
  method: 'patch',
  path: '/settings/safety',
  tag: 'Settings',
  summary: 'Change settings that apply at once: shadow mode, kill switch and caps',
  task: 'R07',
  permission: 'safety.manage',
  body: updateSafetyBodySchema,
  ok: safetySettingsSchema,
});

const proposeRoute = guarded({
  id: 'proposeSafetyChange',
  method: 'post',
  path: '/settings/safety/proposals',
  tag: 'Settings',
  summary: 'Propose enabling auto-resolve or auto-execution',
  task: 'R07',
  permission: 'safety.manage',
  body: proposeSafetyChangeBodySchema,
  ok: pendingSafetyChangeSchema,
  status: 201,
  errors: [409],
});

const confirmRoute = guarded({
  id: 'confirmSafetyChange',
  method: 'post',
  path: '/settings/safety/proposals/{id}/confirm',
  tag: 'Settings',
  summary: 'Confirm a proposal. It must be a different admin from the proposer',
  task: 'R07',
  permission: 'safety.manage',
  params: idPathParam('psc_01J9Z'),
  ok: safetySettingsSchema,
  errors: [404, 409],
});

const cancelRoute = guarded({
  id: 'cancelSafetyChange',
  method: 'delete',
  path: '/settings/safety/proposals/{id}',
  tag: 'Settings',
  summary: 'Withdraw a pending proposal',
  task: 'R07',
  permission: 'safety.manage',
  params: idPathParam('psc_01J9Z'),
  status: 204,
  errors: [404],
});

const listWebhooksRoute = guarded({
  id: 'listWebhooks',
  method: 'get',
  path: '/settings/webhooks',
  tag: 'Settings',
  summary: 'Outbound webhook endpoints',
  task: 'I03',
  permission: 'webhooks.manage',
  ok: itemsOf(webhookEndpointSchema, 'WebhookList'),
});

const createWebhookRoute = guarded({
  id: 'createWebhook',
  method: 'post',
  path: '/settings/webhooks',
  tag: 'Settings',
  summary: 'Register an outbound endpoint. The signing secret is shown once',
  task: 'I03',
  permission: 'webhooks.manage',
  body: createWebhookBodySchema,
  ok: createdWebhookSchema,
  status: 201,
  errors: [409],
});

const updateWebhookRoute = guarded({
  id: 'updateWebhook',
  method: 'patch',
  path: '/settings/webhooks/{id}',
  tag: 'Settings',
  summary: 'Change the events or disable an endpoint',
  task: 'I03',
  permission: 'webhooks.manage',
  params: idPathParam('whk_01J9Z'),
  body: updateWebhookBodySchema,
  ok: webhookEndpointSchema,
  errors: [404],
});

const deleteWebhookRoute = guarded({
  id: 'deleteWebhook',
  method: 'delete',
  path: '/settings/webhooks/{id}',
  tag: 'Settings',
  summary: 'Remove an endpoint',
  task: 'I03',
  permission: 'webhooks.manage',
  params: idPathParam('whk_01J9Z'),
  status: 204,
  errors: [404],
});

const deliveriesRoute = guarded({
  id: 'listWebhookDeliveries',
  method: 'get',
  path: '/settings/webhooks/{id}/deliveries',
  tag: 'Settings',
  summary: 'Recent deliveries for an endpoint',
  task: 'I03',
  permission: 'webhooks.manage',
  params: idPathParam('whk_01J9Z'),
  ok: itemsOf(webhookDeliverySchema, 'WebhookDeliveryList'),
  errors: [404],
});

const getModelRoute = guarded({
  id: 'getModelProfile',
  method: 'get',
  path: '/settings/model-profile',
  tag: 'Settings',
  summary: 'The active model profile for the workspace',
  task: 'K05',
  permission: 'model_profile.manage',
  ok: modelProfileSelectionSchema,
});

const setModelRoute = guarded({
  id: 'setModelProfile',
  method: 'put',
  path: '/settings/model-profile',
  tag: 'Settings',
  summary: 'Switch the active model profile',
  task: 'K05',
  permission: 'model_profile.manage',
  body: modelProfileSelectionSchema,
  ok: modelProfileSelectionSchema,
  errors: [404],
});

const listGrantsRoute = guarded({
  id: 'listBreakGlassGrants',
  method: 'get',
  path: '/settings/break-glass',
  tag: 'Settings',
  summary: 'Grants given to platform operators, with how often each was used',
  task: 'R06',
  permission: 'break_glass.grant',
  ok: itemsOf(breakGlassGrantSchema, 'BreakGlassList'),
});

const createGrantRoute = guarded({
  id: 'createBreakGlassGrant',
  method: 'post',
  path: '/settings/break-glass',
  tag: 'Settings',
  summary: 'Give a named operator time-boxed, read-only access to named cases',
  task: 'R06',
  permission: 'break_glass.grant',
  body: createBreakGlassBodySchema,
  ok: breakGlassGrantSchema,
  status: 201,
  errors: [404],
});

const revokeGrantRoute = guarded({
  id: 'revokeBreakGlassGrant',
  method: 'post',
  path: '/settings/break-glass/{id}/revoke',
  tag: 'Settings',
  summary: 'End a grant now',
  task: 'R06',
  permission: 'break_glass.grant',
  params: idPathParam('bgg_01J9Z'),
  ok: breakGlassGrantSchema,
  errors: [404, 409],
});

export const settingsRoutes = createRouter()
  .openapi(getSafetyRoute, async (c) =>
    c.json(await getSafetySettings(c.get('db'), c.get('scope')), 200),
  )
  .openapi(updateSafetyRoute, async (c) =>
    c.json(
      await updateSafetySettings(
        { ...actorDeps(c), enqueue: (caseId) => c.get('enqueueCase')(c.get('scope'), caseId) },
        validated<typeof updateSafetyBodySchema>(c, 'json'),
      ),
      200,
    ),
  )
  .openapi(proposeRoute, async (c) =>
    c.json(
      await proposeSafetyChange(
        actorDeps(c),
        validated<typeof proposeSafetyChangeBodySchema>(c, 'json'),
      ),
      201,
    ),
  )
  .openapi(confirmRoute, async (c) =>
    c.json(await confirmSafetyChange(actorDeps(c), idParam(c)), 200),
  )
  .openapi(cancelRoute, async (c) => {
    await cancelSafetyChange(actorDeps(c), idParam(c));
    return c.body(null, 204);
  })
  .openapi(listWebhooksRoute, async (c) =>
    c.json(await listWebhooks(c.get('db'), c.get('scope')), 200),
  )
  .openapi(createWebhookRoute, async (c) =>
    c.json(
      await createWebhook(webhookDeps(c), validated<typeof createWebhookBodySchema>(c, 'json')),
      201,
    ),
  )
  .openapi(updateWebhookRoute, async (c) =>
    c.json(
      await updateWebhook(
        webhookDeps(c),
        idParam(c),
        validated<typeof updateWebhookBodySchema>(c, 'json'),
      ),
      200,
    ),
  )
  .openapi(deleteWebhookRoute, async (c) => {
    await deleteWebhook(webhookDeps(c), idParam(c));
    return c.body(null, 204);
  })
  .openapi(deliveriesRoute, async (c) =>
    c.json(await listDeliveries(c.get('db'), c.get('scope'), idParam(c)), 200),
  )
  .openapi(getModelRoute, async (c) =>
    c.json({ active_profile: await c.get('config').get('ai.active_profile') }, 200),
  )
  .openapi(setModelRoute, async (c) => {
    const { active_profile: requested } = validated<typeof modelProfileSelectionSchema>(c, 'json');
    if (!parseProfiles(c.env.AI_PROFILES).some((p) => p.name === requested)) {
      throw new HttpError(404, 'not_found', `There is no model profile called "${requested}".`);
    }
    const before = await c.get('config').get('ai.active_profile');
    await c.get('config').update({ 'ai.active_profile': requested }, c.get('user').email);
    await appendEntry(c.get('db'), c.get('scope'), {
      kind: 'config_change',
      input: { actor: c.get('user').email, change: 'model_profile' },
      output: { before: { active_profile: before }, after: { active_profile: requested } },
    });
    return c.json({ active_profile: requested }, 200);
  })
  .openapi(listGrantsRoute, async (c) => c.json(await listGrants(c.get('db'), c.get('scope')), 200))
  .openapi(createGrantRoute, async (c) =>
    c.json(
      await createGrant(actorDeps(c), validated<typeof createBreakGlassBodySchema>(c, 'json')),
      201,
    ),
  )
  .openapi(revokeGrantRoute, async (c) => c.json(await revokeGrant(actorDeps(c), idParam(c)), 200));
