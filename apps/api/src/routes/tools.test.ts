import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { staff } from '../db/schema';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

const person = (id: string, staffId: string, role: string, workspaceId = 'ws_demo') => ({
  id,
  workspaceId,
  staffId,
  name: id,
  email: `${id}@bank.example`,
  role: role as 'admin',
  status: 'active' as const,
  createdAt: NOW,
  lastSignInAt: NOW,
});

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  sqlite
    .prepare(
      `insert into workspaces (id, name, slug, created_at, updated_at) values ('ws_other', 'Other', 'other', 1, 1)`,
    )
    .run();
  await db
    .insert(staff)
    .values([
      person('ada', '100001', 'admin'),
      person('tunde', '100002', 'analyst'),
      person('oth', '200001', 'admin', 'ws_other'),
    ]);
  for (const [ws, id] of [
    ['ws_demo', 'con_a'],
    ['ws_other', 'con_b'],
  ] as const) {
    sqlite
      .prepare(
        `insert into connections (id, workspace_id, name, base_url, allowed_hosts_json, auth_type, created_at, updated_at) values (?, ?, 'paystack', 'https://api.paystack.co', '["api.paystack.co"]', 'none', 1, 1)`,
      )
      .run(id, ws);
  }
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function call(method: string, path: string, body?: unknown, as = '100001', fetcher?: typeof fetch) {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
  } as unknown as AppEnv;
  return createApp({ db, ...(fetcher ? { fetch: fetcher } : {}) }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'content-type': 'application/json', 'x-dev-user': as },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());

function definition(overrides: Record<string, unknown> = {}) {
  return {
    name: 'verify_transfer',
    description: 'Looks up a transfer by its reference.',
    connection: 'paystack',
    request: { method: 'GET', path: '/transaction/verify/{reference}' },
    inputs: {
      reference: { type: 'string', pattern: '[A-Za-z0-9_-]+' },
    },
    response: {
      example: { data: { status: 'success' } },
      fields: [{ path: 'data.status', meaning: 'Outcome of the transfer' }],
    },
    ...overrides,
  };
}

const create = async (def = definition(), as = '100001') => {
  const res = await call('POST', '/tools', { definition: def }, as);
  return { res, body: await json(res) };
};

describe('tools', () => {
  it('creates a tool with version 1', async () => {
    const { res, body } = await create();
    expect(res.status).toBe(201);
    expect(body.current.version).toBe(1);
    expect(body.versions).toHaveLength(1);
    expect(body.health.state).toBe('unknown');
  });

  it('rejects a duplicate name', async () => {
    await create();
    const { res } = await create();
    expect(res.status).toBe(409);
  });

  it('rejects an unknown connection', async () => {
    const { res } = await create(definition({ connection: 'nope' }));
    expect(res.status).toBe(400);
  });

  it('publishing changed definitions makes new versions and leaves old ones untouched', async () => {
    const { body } = await create();
    const before = sqlite.prepare('select * from tool_versions').all();
    const second = await call('POST', `/tools/${body.id}/versions`, {
      definition: definition({ description: 'Looks up a transfer status by reference.' }),
    });
    expect(second.status).toBe(201);
    expect((await json(second)).version).toBe(2);
    const third = await call('POST', `/tools/${body.id}/versions`, {
      definition: definition({ description: 'Looks up a transfer status by reference id.' }),
    });
    expect((await json(third)).version).toBe(3);

    const after = sqlite.prepare('select * from tool_versions order by version').all();
    expect(after).toHaveLength(3);
    expect(after[0]).toEqual(before[0]);

    const detail = await json(await call('GET', `/tools/${body.id}`));
    expect(detail.current.version).toBe(3);
    expect(detail.versions.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
  });

  it('does not add a version when the definition is unchanged', async () => {
    const { body } = await create();
    const res = await call('POST', `/tools/${body.id}/versions`, { definition: definition() });
    expect(res.status).toBe(201);
    expect((await json(res)).version).toBe(1);
    expect(sqlite.prepare('select count(*) as n from tool_versions').get()).toEqual({ n: 1 });
  });

  it('refuses a version that renames the tool', async () => {
    const { body } = await create();
    const res = await call('POST', `/tools/${body.id}/versions`, {
      definition: definition({ name: 'other_name' }),
    });
    expect(res.status).toBe(400);
  });

  it('lists tools and keeps workspaces apart', async () => {
    const { body } = await create();
    const mine = await json(await call('GET', '/tools'));
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]).toMatchObject({ name: 'verify_transfer', current_version: 1 });

    const theirs = await json(await call('GET', '/tools', undefined, '200001'));
    expect(theirs.items).toEqual([]);
    expect((await call('GET', `/tools/${body.id}`, undefined, '200001')).status).toBe(404);
    expect(
      (
        await call(
          'POST',
          `/tools/${body.id}/versions`,
          { definition: definition({ description: 'A different description here.' }) },
          '200001',
        )
      ).status,
    ).toBe(404);
    expect((await create(definition(), '200001')).res.status).toBe(201);
  });

  it('lets analysts read but not write', async () => {
    const { body } = await create();
    expect((await call('GET', '/tools', undefined, '100002')).status).toBe(200);
    expect((await call('GET', `/tools/${body.id}`, undefined, '100002')).status).toBe(200);
    expect((await create(definition({ name: 'second_tool' }), '100002')).res.status).toBe(403);
  });

  it('rejects a free-text input without a pattern or enum', async () => {
    const { res } = await create(definition({ inputs: { reference: { type: 'string' } } }));
    expect(res.status).toBe(400);
  });

  it('refuses to run a check for a tool with no check values', async () => {
    const { body } = await create();
    const res = await call('POST', `/tools/${body.id}/check`);
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('no_check_values');
  });

  it('runs a check for a tool with check values and records it', async () => {
    const { body } = await create(
      definition({ health: { probe_input: { reference: 'REF-1' }, interval_seconds: 300 } }),
    );
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: { status: 'success' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ) as unknown as typeof fetch;
    const res = await call('POST', `/tools/${body.id}/check`, undefined, '100001', fetcher);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ ok: true, drift: false });
    const detail = await json(await call('GET', `/tools/${body.id}`));
    expect(detail.recent_checks).toHaveLength(1);
    expect(detail.recent_checks[0].source).toBe('probe');
  });

  it('keeps analysts from running checks', async () => {
    const { body } = await create();
    expect((await call('POST', `/tools/${body.id}/check`, undefined, '100002')).status).toBe(403);
  });
});
