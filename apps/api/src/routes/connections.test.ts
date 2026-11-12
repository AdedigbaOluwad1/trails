import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { staff } from '../db/schema';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);
const MASTER = 'a-master-key-that-is-at-least-32-characters-long';
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let fetchFn: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  sqlite
    .prepare(
      `insert into workspaces (id, name, slug, created_at, updated_at) values ('ws_other', 'Other', 'other', 1, 1)`,
    )
    .run();
  await db.insert(staff).values([
    {
      id: 'usr_ada',
      staffId: '100001',
      name: 'Ada',
      email: 'ada@bank.example',
      role: 'admin',
      status: 'active',
      createdAt: NOW,
      lastSignInAt: NOW,
    },
    {
      id: 'usr_tun',
      staffId: '100002',
      name: 'Tunde',
      email: 'tunde@bank.example',
      role: 'analyst',
      status: 'active',
      createdAt: NOW,
      lastSignInAt: NOW,
    },
    {
      id: 'usr_oth',
      workspaceId: 'ws_other',
      staffId: '200001',
      name: 'Other',
      email: 'other@other.example',
      role: 'admin',
      status: 'active',
      createdAt: NOW,
      lastSignInAt: NOW,
    },
  ]);
  fetchFn = vi.fn(async () => new Response('ok', { status: 200 }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function call(method: string, path: string, body?: unknown, as = '100001', masterKey = MASTER) {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    SECRETS_MASTER_KEY: masterKey,
  } as unknown as AppEnv;
  return createApp({ db, fetch: fetchFn as unknown as typeof fetch }).request(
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

const base = {
  name: 'paystack',
  base_url: 'https://api.paystack.co',
  allowed_hosts: ['api.paystack.co'],
  auth_type: 'bearer',
  secret: 'sk_live_supersecret',
};

async function create(overrides: Record<string, unknown> = {}, as = '100001') {
  const res = await call('POST', '/connections', { ...base, ...overrides }, as);
  return { res, body: await json(res) };
}

async function addTool(connection: string) {
  const res = await call('POST', '/tools', {
    definition: {
      name: 'verify_transfer',
      description: 'Looks up a transfer by its reference.',
      connection,
      request: { method: 'GET', path: '/transaction/verify/{reference}' },
      inputs: { reference: { type: 'string', pattern: '[A-Za-z0-9_-]+' } },
      response: {
        example: { data: { status: 'success' } },
        fields: [{ path: 'data.status', meaning: 'Outcome of the transfer' }],
      },
    },
  });
  expect(res.status).toBe(201);
}

describe('POST /connections', () => {
  it('creates a connection and never returns the secret', async () => {
    const { res, body } = await create();
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      name: 'paystack',
      has_secret: true,
      auth_type: 'bearer',
      allowed_hosts: ['api.paystack.co'],
      tools_using: 0,
    });
    expect(JSON.stringify(body)).not.toContain('sk_live_supersecret');
    expect(Object.keys(body)).not.toContain('secret');
  });

  it('stores only ciphertext in the database', async () => {
    await create();
    const row = sqlite.prepare('select * from connections').get() as Record<string, unknown>;
    expect(JSON.stringify(row)).not.toContain('sk_live_supersecret');
    expect(row.secret_ciphertext).toEqual(expect.any(String));
    expect(row.secret_iv).toEqual(expect.any(String));
    expect(row.workspace_id).toBe('ws_demo');
  });

  it('normalises and de-duplicates allowed hosts', async () => {
    const { body } = await create({
      allowed_hosts: ['API.Paystack.co', 'api.paystack.co'],
    });
    expect(body.allowed_hosts).toEqual(['api.paystack.co']);
  });

  it('rejects a base URL whose host is not on the allow-list', async () => {
    const { res, body } = await create({ allowed_hosts: ['other.example.com'] });
    expect(res.status).toBe(400);
    expect(body.error.code).toBe('host_not_allowed');
  });

  it.each(['http://api.paystack.co', 'https://10.0.0.1', 'https://localhost'])(
    'rejects the base URL %s',
    async (base_url) => {
      const host = new URL(base_url).hostname;
      const { res } = await create({ base_url, allowed_hosts: [host] });
      expect(res.status).toBe(400);
    },
  );

  it('rejects a private or bare host in the allow-list', async () => {
    for (const host of ['10.0.0.1', 'localhost', 'https://api.paystack.co']) {
      const { res } = await create({ allowed_hosts: [host] });
      expect(res.status).toBe(400);
    }
  });

  it('requires a secret for an auth type that uses one', async () => {
    expect((await create({ secret: undefined })).res.status).toBe(400);
    expect((await create({ auth_type: 'none', secret: undefined })).res.status).toBe(201);
  });

  it('returns 409 for a duplicate name in the same workspace', async () => {
    await create();
    expect((await create()).res.status).toBe(409);
  });

  it('allows the same name in a different workspace', async () => {
    await create();
    const other = await create({}, '200001');
    expect(other.res.status).toBe(201);
    const rows = sqlite.prepare('select workspace_id from connections order by workspace_id').all();
    expect(rows).toEqual([{ workspace_id: 'ws_demo' }, { workspace_id: 'ws_other' }]);
  });

  it('answers 503 when the master key is not configured', async () => {
    const res = await call('POST', '/connections', base, '100001', '');
    expect(res.status).toBe(503);
    expect((await json(res)).error.code).toBe('secrets_not_configured');
    expect(sqlite.prepare('select count(*) as n from connections').get()).toEqual({ n: 0 });
  });

  it('is limited to admins', async () => {
    const { res } = await create({}, '100002');
    expect(res.status).toBe(403);
    expect(sqlite.prepare('select count(*) as n from connections').get()).toEqual({ n: 0 });
  });
});

describe('reading connections', () => {
  it('lists only the caller workspace and never exposes secret fields', async () => {
    await create();
    await create({ name: 'other-co' }, '200001');
    const list = await json(await call('GET', '/connections'));
    expect(list.items.map((c: { name: string }) => c.name)).toEqual(['paystack']);
    const text = JSON.stringify(list);
    expect(text).not.toContain('sk_live_supersecret');
    expect(text).not.toMatch(/ciphertext|secret_iv/);
  });

  it('does not reveal a connection from another workspace', async () => {
    const { body } = await create({}, '200001');
    expect((await call('GET', `/connections/${body.id}`)).status).toBe(404);
    expect((await call('GET', `/connections/${body.id}`, undefined, '200001')).status).toBe(200);
  });

  it('forbids analysts from listing', async () => {
    expect((await call('GET', '/connections', undefined, '100002')).status).toBe(403);
  });
});

describe('PATCH /connections/{id}', () => {
  it('changes the allow-list while keeping the base host on it', async () => {
    const { body } = await create();
    const ok = await call('PATCH', `/connections/${body.id}`, {
      allowed_hosts: ['api.paystack.co', 'files.paystack.co'],
    });
    expect(ok.status).toBe(200);
    expect((await json(ok)).allowed_hosts).toEqual(['api.paystack.co', 'files.paystack.co']);
    const bad = await call('PATCH', `/connections/${body.id}`, {
      allowed_hosts: ['files.paystack.co'],
    });
    expect(bad.status).toBe(400);
  });

  it('refuses to change another workspace connection', async () => {
    const { body } = await create({}, '200001');
    const res = await call('PATCH', `/connections/${body.id}`, {
      allowed_hosts: ['x.example.com'],
    });
    expect(res.status).toBe(404);
  });
});

describe('editing and deleting a connection', () => {
  it('renames an unused connection and refuses a name that is taken', async () => {
    const { body } = await create();
    await create({ name: 'other-api' });
    const taken = await call('PATCH', `/connections/${body.id}`, { name: 'other-api' });
    expect(taken.status).toBe(409);
    const ok = await call('PATCH', `/connections/${body.id}`, { name: 'paystack-live' });
    expect(ok.status).toBe(200);
    expect((await json(ok)).name).toBe('paystack-live');
  });

  it('refuses to rename or delete a connection that tools refer to', async () => {
    const { body } = await create();
    await addTool('paystack');
    const rename = await call('PATCH', `/connections/${body.id}`, { name: 'paystack-live' });
    expect(rename.status).toBe(409);
    expect((await json(rename)).error.code).toBe('in_use');
    const del = await call('DELETE', `/connections/${body.id}`);
    expect(del.status).toBe(409);
  });

  it('deletes an unused connection and hides it from the list', async () => {
    const { body } = await create();
    const del = await call('DELETE', `/connections/${body.id}`);
    expect(del.status).toBe(204);
    const list = await json(await call('GET', '/connections'));
    expect(list.items).toHaveLength(0);
    expect((await call('DELETE', `/connections/${body.id}`)).status).toBe(404);
  });

  it('does not delete another workspace connection', async () => {
    const { body } = await create({}, '200001');
    expect((await call('DELETE', `/connections/${body.id}`)).status).toBe(404);
  });

  it('changes the base URL only to a host on the allow-list', async () => {
    const { body } = await create();
    const ok = await call('PATCH', `/connections/${body.id}`, {
      base_url: 'https://api.paystack.co/v2',
    });
    expect(ok.status).toBe(200);
    expect((await json(ok)).base_url).toBe('https://api.paystack.co/v2');
    const bad = await call('PATCH', `/connections/${body.id}`, {
      base_url: 'https://evil.example.com',
    });
    expect(bad.status).toBe(400);
  });

  it('is limited to admins', async () => {
    const { body } = await create();
    expect((await call('DELETE', `/connections/${body.id}`, undefined, '100002')).status).toBe(403);
  });
});

describe('connection test path', () => {
  it('tests the configured path instead of the root and can clear it', async () => {
    const { body } = await create({ base_url: 'https://api.paystack.co/v1', test_path: '/health' });
    expect(body.test_path).toBe('/health');
    await call('POST', `/connections/${body.id}/test`);
    const [url] = fetchFn.mock.calls[0] as [URL];
    expect(String(url)).toBe('https://api.paystack.co/v1/health');
    const cleared = await call('PATCH', `/connections/${body.id}`, { test_path: null });
    expect((await json(cleared)).test_path).toBeNull();
  });

  it('rejects a test path that is not a path', async () => {
    expect((await create({ test_path: 'https://evil.example.com' })).res.status).toBe(400);
    expect((await create({ test_path: '//evil.example.com' })).res.status).toBe(400);
  });
});

describe('PUT /connections/{id}/secret', () => {
  it('replaces the secret write-only and bumps the timestamp', async () => {
    const { body } = await create();
    const before = sqlite.prepare('select secret_ciphertext, secret_iv from connections').get();
    const res = await call('PUT', `/connections/${body.id}/secret`, { secret: 'sk_live_rotated' });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    const after = sqlite.prepare('select secret_ciphertext, secret_iv from connections').get();
    expect(after).not.toEqual(before);
    expect(JSON.stringify(after)).not.toContain('sk_live_rotated');
    const read = await json(await call('GET', `/connections/${body.id}`));
    expect(JSON.stringify(read)).not.toContain('sk_live_rotated');
  });

  it('rejects an empty secret and a connection with no auth', async () => {
    const { body } = await create();
    expect((await call('PUT', `/connections/${body.id}/secret`, { secret: '' })).status).toBe(400);
    const none = await create({ name: 'open-api', auth_type: 'none', secret: undefined });
    expect((await call('PUT', `/connections/${none.body.id}/secret`, { secret: 'x' })).status).toBe(
      409,
    );
  });

  it('refuses another workspace connection', async () => {
    const { body } = await create({}, '200001');
    expect((await call('PUT', `/connections/${body.id}/secret`, { secret: 'x' })).status).toBe(404);
  });
});

describe('POST /connections/{id}/test', () => {
  it('calls the host with the decrypted credential and does not follow redirects', async () => {
    const { body } = await create();
    const res = await call('POST', `/connections/${body.id}/test`);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ ok: true, status: 200, error: null });
    const [url, init] = fetchFn.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe('https://api.paystack.co/');
    expect(init.redirect).toBe('manual');
    expect(init.headers).toEqual({ authorization: 'Bearer sk_live_supersecret' });
  });

  it('reports a rejected credential without echoing it', async () => {
    fetchFn.mockResolvedValueOnce(new Response('no', { status: 401 }));
    const { body } = await create();
    const result = await json(await call('POST', `/connections/${body.id}/test`));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/rejected/);
    expect(JSON.stringify(result)).not.toContain('sk_live_supersecret');
  });

  it('reports an unreachable host', async () => {
    fetchFn.mockRejectedValueOnce(new Error('boom'));
    const { body } = await create();
    const result = await json(await call('POST', `/connections/${body.id}/test`));
    expect(result).toMatchObject({ ok: false, status: null, error: 'Could not reach the host.' });
  });

  it('re-checks the allow-list at call time and sends nothing', async () => {
    const { body } = await create();
    sqlite.prepare(`update connections set allowed_hosts_json = '["other.example.com"]'`).run();
    const res = await call('POST', `/connections/${body.id}/test`);
    expect(res.status).toBe(400);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('re-checks private ranges at call time', async () => {
    const { body } = await create();
    sqlite
      .prepare(
        `update connections set base_url = 'https://10.0.0.1', allowed_hosts_json = '["10.0.0.1"]'`,
      )
      .run();
    expect((await call('POST', `/connections/${body.id}/test`)).status).toBe(400);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('cannot decrypt a secret moved to another workspace row', async () => {
    const mine = await create();
    const theirs = await create({ name: 'theirs' }, '200001');
    const stolen = sqlite
      .prepare('select secret_ciphertext, secret_iv from connections where id = ?')
      .get(theirs.body.id) as { secret_ciphertext: string; secret_iv: string };
    sqlite
      .prepare('update connections set secret_ciphertext = ?, secret_iv = ? where id = ?')
      .run(stolen.secret_ciphertext, stolen.secret_iv, mine.body.id);
    const res = await call('POST', `/connections/${mine.body.id}/test`);
    expect(res.status).toBe(500);
    expect((await json(res)).error.code).toBe('secret_unreadable');
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
