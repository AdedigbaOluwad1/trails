import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMiddleware } from 'hono/factory';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, OPENAPI_CONFIG } from './app';
import type { AppEnv } from './env';
import { HttpError, onError, validationHook, notFound } from './errors';
import { requirePermission } from './middleware/auth';
import { requestId } from './middleware/requestId';
import { createTestDb } from './test/db';
import type { HonoEnv } from './types';

const devEnv = { AUTH_MODE: 'dev' } as AppEnv;
const accessEnv = { AUTH_MODE: 'access' } as AppEnv;

describe('health and me', () => {
  it('serves health without auth', async () => {
    const res = await createApp({ db: createTestDb().db }).request('/api/v1/health', {}, accessEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: expect.any(String) });
  });

  it('returns the dev admin in dev auth mode', async () => {
    const res = await createApp({ db: createTestDb().db }).request('/api/v1/me', {}, devEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      email: 'dev@local',
      name: 'Dev user',
      staff_id: '000000',
      role: 'admin',
      auth_mode: 'dev',
      signed_in_at: expect.any(Number),
    });
  });

  it('rejects unauthenticated requests when not in dev mode', async () => {
    const res = await createApp({ db: createTestDb().db }).request('/api/v1/me', {}, accessEnv);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });
});

describe('request id and logging', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('generates a request id and echoes a valid incoming one', async () => {
    const generated = await createApp({ db: createTestDb().db }).request(
      '/api/v1/health',
      {},
      devEnv,
    );
    expect(generated.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);

    const echoed = await createApp({ db: createTestDb().db }).request(
      '/api/v1/health',
      { headers: { 'x-request-id': 'req-abc.123' } },
      devEnv,
    );
    expect(echoed.headers.get('x-request-id')).toBe('req-abc.123');

    const bad = await createApp({ db: createTestDb().db }).request(
      '/api/v1/health',
      { headers: { 'x-request-id': 'bad id with spaces' } },
      devEnv,
    );
    expect(bad.headers.get('x-request-id')).not.toBe('bad id with spaces');
  });

  it('writes one structured JSON log line per request', async () => {
    await createApp({ db: createTestDb().db }).request('/api/v1/health', {}, devEnv);
    const line = vi.mocked(console.log).mock.calls.at(-1)?.[0] as string;
    expect(JSON.parse(line)).toMatchObject({
      level: 'info',
      msg: 'request',
      request_id: expect.any(String),
      method: 'GET',
      path: '/api/v1/health',
      status: 200,
      duration_ms: expect.any(Number),
    });
  });
});

describe('error handling', () => {
  const echoRoute = createRoute({
    method: 'post',
    path: '/echo',
    request: {
      query: z.object({ page: z.coerce.number().int().min(1) }),
      body: {
        content: { 'application/json': { schema: z.object({ name: z.string().min(2) }) } },
      },
    },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({}) } } },
    },
  });

  function appWithRoutes() {
    const app = createApp({ db: createTestDb().db });
    const extra = new OpenAPIHono<HonoEnv>({ defaultHook: validationHook });
    extra.openapi(echoRoute, (c) => c.json({}, 200));
    extra.get('/boom', () => {
      throw new Error('database exploded at /secret/path');
    });
    extra.get('/teapot', () => {
      throw new HttpError(409, 'invalid_state', 'Not allowed now', { current: 'resolved' });
    });
    app.route('/api/v1', extra);
    return app;
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('returns the standard shape with field details for validation errors', async () => {
    const res = await appWithRoutes().request(
      '/api/v1/echo?page=0',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'x' }),
      },
      devEnv,
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: Record<string, unknown> };
    expect(json.error).toMatchObject({
      code: 'validation_error',
      message: expect.any(String),
      request_id: res.headers.get('x-request-id'),
    });
    expect(json.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ in: 'query', path: 'page' })]),
    );
  });

  it('returns 400 for malformed JSON bodies', async () => {
    const res = await appWithRoutes().request(
      '/api/v1/echo?page=1',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' },
      devEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: expect.any(String) } });
  });

  it('maps HttpError to its status, code and details', async () => {
    const res = await appWithRoutes().request('/api/v1/teapot', {}, devEnv);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: {
        code: 'invalid_state',
        message: 'Not allowed now',
        details: { current: 'resolved' },
      },
    });
  });

  it('hides internals for unexpected errors', async () => {
    const res = await appWithRoutes().request('/api/v1/boom', {}, devEnv);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'internal_error' } });
    expect(text).not.toContain('secret');
    expect(text).not.toContain('exploded');
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('returns a JSON 404 for unknown routes', async () => {
    const res = await createApp({ db: createTestDb().db }).request('/api/v1/nothing', {}, devEnv);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('requirePermission', () => {
  function appWithRole(role: 'admin' | 'analyst' | 'viewer') {
    const app = new OpenAPIHono<HonoEnv>();
    app.use('*', requestId);
    app.use(
      '*',
      createMiddleware<HonoEnv>(async (c, next) => {
        c.set('user', { email: 'x@y.z', role });
        await next();
      }),
    );
    app.onError(onError);
    app.notFound(notFound);
    app.put('/config', requirePermission('settings.edit'), (c) => c.json({ ok: true }));
    return app;
  }

  it('allows an admin and returns 403 for non-admins', async () => {
    expect((await appWithRole('admin').request('/config', { method: 'PUT' })).status).toBe(200);
    for (const role of ['analyst', 'viewer'] as const) {
      const res = await appWithRole(role).request('/config', { method: 'PUT' });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: { code: 'forbidden' } });
    }
  });
});

describe('openapi document', () => {
  const doc = createApp({ db: createTestDb().db }).getOpenAPI31Document(
    OPENAPI_CONFIG,
  ) as unknown as {
    openapi: string;
    info: { title: string; version: string };
    paths: Record<
      string,
      Record<string, { summary?: string; tags?: string[]; responses?: object }>
    >;
    components: { schemas: Record<string, unknown> };
  };

  it('is a 3.1 document with the expected paths and error schema', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBeTruthy();
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/api/v1/health', '/api/v1/me']),
    );
    expect(doc.components.schemas).toHaveProperty('Error');
  });

  it('documents every operation with a summary, tags and responses', () => {
    for (const methods of Object.values(doc.paths)) {
      for (const op of Object.values(methods)) {
        expect(op.summary).toBeTruthy();
        expect(op.tags?.length).toBeGreaterThan(0);
        expect(Object.keys(op.responses ?? {}).length).toBeGreaterThan(0);
      }
    }
  });

  it('has no dangling $refs', () => {
    const refs: string[] = [];
    JSON.stringify(doc, (key, value) => {
      if (key === '$ref' && typeof value === 'string') refs.push(value);
      return value;
    });
    for (const ref of refs) {
      expect(ref).toMatch(/^#\/components\/schemas\//);
      expect(doc.components.schemas).toHaveProperty(ref.split('/').pop()!);
    }
  });

  it('matches the committed openapi.json', () => {
    const committed = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'openapi.json'), 'utf8'),
    );
    expect(committed).toEqual(JSON.parse(JSON.stringify(doc)));
  });
});
