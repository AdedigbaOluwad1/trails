import { createRoute, z } from '@hono/zod-openapi';
import {
  ProfileNotFoundError,
  createProvider,
  parseProfiles,
  resolveProfile,
  toPublicProfiles,
} from '../ai/profiles';
import { ProviderError } from '../ai/provider';
import { COMMON_ERRORS, HttpError, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  aiProfileSchema,
  aiProfileTestResultSchema,
  configUpdateSchema,
  configValuesSchema,
} from '../schemas/config';
import { assertSealedEndpoint, EgressError } from '../security/egress';
import { createRouter } from './router';

const getRoute = createRoute({
  method: 'get',
  path: '/config',
  tags: ['Config'],
  summary: 'Get configuration',
  middleware: [requirePermission('cases.view')],
  responses: {
    200: {
      description: 'All configuration values',
      content: { 'application/json': { schema: configValuesSchema } },
    },
    401: COMMON_ERRORS[401],
    500: COMMON_ERRORS[500],
  },
});

const putRoute = createRoute({
  method: 'put',
  path: '/config',
  tags: ['Config'],
  summary: 'Update configuration',
  middleware: [requirePermission('settings.edit')],
  request: {
    body: { required: true, content: { 'application/json': { schema: configUpdateSchema } } },
  },
  responses: {
    200: {
      description: 'All configuration values after the update',
      content: { 'application/json': { schema: configValuesSchema } },
    },
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed to edit settings'),
    409: errorResponse('The profile is outside the tenant network and this deployment is sealed'),
    500: COMMON_ERRORS[500],
  },
});

const profilesRoute = createRoute({
  method: 'get',
  path: '/config/ai-profiles',
  tags: ['Config'],
  summary: 'List AI profiles',
  middleware: [requirePermission('cases.view')],
  responses: {
    200: {
      description: 'Configured AI profiles. Keys and URLs are never returned.',
      content: { 'application/json': { schema: z.array(aiProfileSchema) } },
    },
    401: COMMON_ERRORS[401],
    500: COMMON_ERRORS[500],
  },
});

const testRoute = createRoute({
  method: 'post',
  path: '/config/ai-profiles/{name}/test',
  tags: ['Config'],
  summary: 'Test an AI profile',
  middleware: [requirePermission('settings.edit')],
  request: {
    params: z.object({
      name: z
        .string()
        .min(1)
        .openapi({ param: { name: 'name', in: 'path' }, example: 'onprem' }),
    }),
  },
  responses: {
    200: {
      description: 'Result of a one-token test completion',
      content: { 'application/json': { schema: aiProfileTestResultSchema } },
    },
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed to edit settings'),
    404: errorResponse('Profile not found'),
    409: errorResponse('The profile is outside the tenant network and this deployment is sealed'),
    500: COMMON_ERRORS[500],
  },
});

function sealedOrConflict(baseUrl: string) {
  try {
    assertSealedEndpoint(baseUrl);
  } catch (error) {
    if (error instanceof EgressError) throw new HttpError(409, error.reason, error.message);
    throw error;
  }
}

export const config = createRouter()
  .openapi(getRoute, async (c) => c.json(await c.get('config').getAll(), 200))
  .openapi(putRoute, async (c) => {
    const update = c.req.valid('json');
    const requested = update['ai.active_profile'];
    if (requested !== undefined) {
      const profile = parseProfiles(c.env.AI_PROFILES).find((p) => p.name === requested);
      if (!profile) {
        throw new HttpError(400, 'validation_error', 'Request validation failed', [
          { in: 'json', path: 'ai.active_profile', message: `Unknown AI profile "${requested}"` },
        ]);
      }
      sealedOrConflict(profile.base_url);
    }
    const values = await c.get('config').update(update, c.get('user').email);
    return c.json(values, 200);
  })
  .openapi(profilesRoute, async (c) => {
    const active = await c.get('config').get('ai.active_profile');
    return c.json(toPublicProfiles(parseProfiles(c.env.AI_PROFILES), active), 200);
  })
  .openapi(testRoute, async (c) => {
    const { name } = c.req.valid('param');
    let resolved;
    try {
      resolved = resolveProfile(c.env, name);
    } catch (error) {
      if (error instanceof ProfileNotFoundError) {
        throw new HttpError(404, 'not_found', error.message);
      }
      if (error instanceof EgressError) {
        throw new HttpError(409, error.reason, error.message);
      }
      throw error;
    }
    const provider = createProvider(resolved, {
      fetch: c.get('fetchFn'),
      timeoutMs: Math.min(15_000, resolved.profile.timeout_ms ?? 15_000),
    });
    const started = Date.now();
    try {
      const result = await provider.chat({
        messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
        max_tokens: 1,
        temperature: 0,
      });
      return c.json(
        {
          ok: true,
          latency_ms: Date.now() - started,
          model: result.raw_model ?? resolved.profile.model,
        },
        200,
      );
    } catch (error) {
      const message = error instanceof ProviderError ? error.message : 'Provider call failed';
      return c.json(
        {
          ok: false,
          latency_ms: Date.now() - started,
          model: resolved.profile.model,
          error: message,
        },
        200,
      );
    }
  });
