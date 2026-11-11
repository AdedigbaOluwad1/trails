import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prepareDeploy } from '../scripts/prepare-deploy';
import { createFakeCloudflare } from '../test/fakeCloudflare';
import { CloudflareApiError, createCloudflareClient } from './cloudflare';
import { parseJsonc } from './jsonc';
import { ensureResources } from './provision';
import { renderDeployConfig, resourceNamesFrom } from './render';

const BASE_PATH = join(import.meta.dirname, '..', '..', 'wrangler.jsonc');
const base = () => parseJsonc(readFileSync(BASE_PATH, 'utf8'));

const NAMES = {
  d1Name: 'trails-db',
  kvTitle: 'trails-cache',
  r2Bucket: 'trails-evidence',
  queues: ['dispute-investigations', 'dispute-investigations-dlq'],
};

function client(fake: ReturnType<typeof createFakeCloudflare>, token = 'good-token') {
  return createCloudflareClient({ accountId: 'acct', token, fetch: fake.fetch });
}

describe('parseJsonc', () => {
  it('reads the committed wrangler config, trailing commas included', () => {
    const config = base();
    expect(config.name).toBe('trails');
    expect(parseJsonc('{"a":[1,2,],"b":{"c":1,},}')).toEqual({ a: [1, 2], b: { c: 1 } });
  });

  it('rejects things that are not objects', () => {
    expect(() => parseJsonc('[1]')).toThrow();
    expect(() => parseJsonc('nope')).toThrow();
  });
});

describe('resourceNamesFrom', () => {
  it('derives every name from the committed config, so there is one source of truth', () => {
    expect(resourceNamesFrom(base())).toEqual(NAMES);
  });
});

describe('Cloudflare client', () => {
  it('sends the token and turns API failures into readable errors without the token', async () => {
    const fake = createFakeCloudflare();
    const bad = client(fake, 'secret-token-123');
    const error = await bad.get('/d1/database').catch((e) => e);
    expect(error).toBeInstanceOf(CloudflareApiError);
    expect(error.status).toBe(403);
    expect(error.message).toContain('Authentication error');
    expect(error.message).toContain('Check the API token permissions');
    expect(error.message).not.toContain('secret-token-123');
  });

  it('reports server errors with the Cloudflare error code', async () => {
    const fake = createFakeCloudflare({ failOn: /GET \/queues/ });
    await expect(client(fake).get('/queues')).rejects.toThrow(/500: Internal error \(code 7003\)/);
  });
});

describe('ensureResources', () => {
  it('creates everything on the first run', async () => {
    const fake = createFakeCloudflare();
    const result = await ensureResources(client(fake), NAMES);
    expect(result.d1Id).toMatch(/^d1-/);
    expect(result.kvId).toMatch(/^kv-/);
    expect(result.created).toEqual([
      'D1 database trails-db',
      'KV namespace trails-cache',
      'R2 bucket trails-evidence',
      'Queue dispute-investigations',
      'Queue dispute-investigations-dlq',
    ]);
    expect(fake.state.queues.map((q) => q.queue_name)).toEqual(NAMES.queues);
  });

  it('creates nothing and returns the same ids on every later run', async () => {
    const fake = createFakeCloudflare();
    const first = await ensureResources(client(fake), NAMES);
    const second = await ensureResources(client(fake), NAMES);
    const third = await ensureResources(client(fake), NAMES);
    expect(second).toEqual({ d1Id: first.d1Id, kvId: first.kvId, r2Enabled: true, created: [] });
    expect(third.created).toEqual([]);
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(5);
  });

  it('reuses what already exists and only adds what is missing', async () => {
    const fake = createFakeCloudflare({
      initial: {
        d1: [{ uuid: 'existing-d1', name: 'trails-db' }],
        queues: [{ queue_id: 'q0', queue_name: 'dispute-investigations' }],
      },
    });
    const result = await ensureResources(client(fake), NAMES);
    expect(result.d1Id).toBe('existing-d1');
    expect(result.created).toEqual([
      'KV namespace trails-cache',
      'R2 bucket trails-evidence',
      'Queue dispute-investigations-dlq',
    ]);
  });

  it('does not mistake similar names for the real ones', async () => {
    const fake = createFakeCloudflare({
      initial: {
        d1: [{ uuid: 'other', name: 'trails-db-old' }],
        kv: [{ id: 'other-kv', title: 'trails-cache-old' }],
        buckets: [{ name: 'trails-evidence-backup' }],
      },
    });
    const result = await ensureResources(client(fake), NAMES);
    expect(result.d1Id).not.toBe('other');
    expect(result.kvId).not.toBe('other-kv');
    expect(result.created).toContain('R2 bucket trails-evidence');
  });

  it('finds a KV namespace on a later page', async () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ id: `kv-${i}`, title: `other-${i}` }));
    const fake = createFakeCloudflare({
      initial: { kv: [...many, { id: 'mine', title: 'trails-cache' }] },
    });
    const result = await ensureResources(client(fake), NAMES);
    expect(result.kvId).toBe('mine');
  });

  it('skips the database and namespace lookups when ids are given', async () => {
    const fake = createFakeCloudflare();
    const result = await ensureResources(client(fake), NAMES, { d1Id: 'my-d1', kvId: 'my-kv' });
    expect(result).toMatchObject({ d1Id: 'my-d1', kvId: 'my-kv' });
    expect(fake.calls.some((c) => c.path.startsWith('/d1') || c.path.startsWith('/storage'))).toBe(
      false,
    );
  });

  it('stops with a clear error if a call fails', async () => {
    const fake = createFakeCloudflare({ failOn: /POST \/r2\/buckets/ });
    await expect(ensureResources(client(fake), NAMES)).rejects.toThrow(
      /POST \/r2\/buckets failed with 500/,
    );
  });
});

type Rendered = ReturnType<typeof JSON.parse>;

describe('when R2 is not enabled on the account', () => {
  it('names the real cause instead of blaming the token', async () => {
    const fake = createFakeCloudflare({ r2Disabled: true });
    const error = await client(fake)
      .get('/r2/buckets')
      .catch((e) => e);
    expect(error).toBeInstanceOf(CloudflareApiError);
    expect(error.code).toBe(10042);
    expect(error.message).toContain('R2 is not turned on for this account yet');
    expect(error.message).not.toContain('token permissions');
  });

  it('still sets up everything else and reports that R2 is off', async () => {
    const fake = createFakeCloudflare({ r2Disabled: true });
    const result = await ensureResources(client(fake), NAMES);
    expect(result.r2Enabled).toBe(false);
    expect(result.created).toEqual([
      'D1 database trails-db',
      'KV namespace trails-cache',
      'Queue dispute-investigations',
      'Queue dispute-investigations-dlq',
    ]);
  });

  it('does not hide other R2 failures', async () => {
    const fake = createFakeCloudflare({ failOn: /GET \/r2\/buckets/ });
    await expect(ensureResources(client(fake), NAMES)).rejects.toThrow(/500/);
    const wrongToken = createFakeCloudflare({ token: 'other' });
    await expect(ensureResources(client(wrongToken), NAMES)).rejects.toThrow(/token permissions/);
  });

  it('reports R2 as on when the bucket exists or can be created', async () => {
    const fake = createFakeCloudflare();
    expect((await ensureResources(client(fake), NAMES)).r2Enabled).toBe(true);
  });

  it('drops the bucket binding from the deploy config', () => {
    const out = renderDeployConfig(base(), {
      accountId: 'a',
      d1Id: 'd',
      kvId: 'k',
      r2Enabled: false,
      accessTeamDomain: 'x.cloudflareaccess.com',
      accessAud: 'aud',
      adminEmails: 'a@b.c',
      aiModel: 'm',
    }) as Record<string, unknown>;
    expect(out.r2_buckets).toBeUndefined();
    expect(out.d1_databases).toBeDefined();
    expect(out.queues).toBeDefined();
  });

  it('prepareDeploy writes a config without R2 and warns clearly', async () => {
    const fake = createFakeCloudflare({ r2Disabled: true });
    const outDir = mkdtempSync(join(tmpdir(), 'deploy-'));
    const result = await prepareDeploy({
      env: {
        CLOUDFLARE_ACCOUNT_ID: 'acct',
        CLOUDFLARE_API_TOKEN: 'good-token',
        ACCESS_TEAM_DOMAIN: 'bank.cloudflareaccess.com',
        ACCESS_AUD: 'aud',
        ADMIN_EMAILS: 'boss@bank.example',
        AI_KEY_HOSTED: 'k',
        SECRETS_MASTER_KEY: 'master-key-of-at-least-thirty-two-characters',
        LEDGER_SIGNING_KEY: 'ledger-key',
        SESSION_SECRET: 'session-secret-of-at-least-thirty-two-characters',
        ADMIN_EMAIL: 'admin@bank.example',
        ADMIN_PASSWORD: 'first-password',
      },
      baseConfigPath: BASE_PATH,
      outDir,
      fetch: fake.fetch,
      log: () => undefined,
    });
    const config = JSON.parse(readFileSync(result.configPath, 'utf8'));
    expect(config.r2_buckets).toBeUndefined();
    expect(config.d1_databases[0].database_id).toMatch(/^d1-/);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('R2 is not enabled');
    expect(result.warnings[0]).toContain('re-run');
  });
});

describe('renderDeployConfig', () => {
  const inputs = {
    accountId: 'acct123',
    d1Id: 'd1-abc',
    kvId: 'kv-abc',
    accessTeamDomain: 'bank.cloudflareaccess.com',
    accessAud: 'aud-tag',
    adminEmails: 'boss@bank.example',
    aiModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  };

  it('fills in real ids and production settings without touching the committed config', () => {
    const original = base();
    const frozen = JSON.stringify(original);
    const out = renderDeployConfig(original, inputs) as Rendered;
    expect(JSON.stringify(original)).toBe(frozen);
    expect(out.d1_databases[0].database_id).toBe('d1-abc');
    expect(out.kv_namespaces[0].id).toBe('kv-abc');
    expect(out.compatibility_flags).toContain('nodejs_compat');
    expect(out.assets.run_worker_first).toEqual(['/api/*']);
    expect(out.$schema).toBeUndefined();
  });

  it('turns on Access, Queues and the hosted profile', () => {
    const out = renderDeployConfig(base(), inputs) as Rendered;
    expect(out.vars).toMatchObject({
      AUTH_MODE: 'access',
      INVESTIGATE_INLINE: 'false',
      ADMIN_EMAILS: 'boss@bank.example',
      ACCESS_TEAM_DOMAIN: 'bank.cloudflareaccess.com',
      ACCESS_AUD: 'aud-tag',
      AI_ACTIVE_PROFILE: 'hosted',
    });
    const profiles = JSON.parse(out.vars.AI_PROFILES);
    expect(profiles).toEqual([
      {
        name: 'hosted',
        label: 'Workers AI',
        kind: 'hosted',
        base_url: 'https://api.cloudflare.com/client/v4/accounts/acct123/ai/v1',
        model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      },
    ]);
    expect(JSON.stringify(out)).not.toContain('localhost');
  });

  it('limits the investigation consumer concurrency but not the dead-letter consumer', () => {
    const out = renderDeployConfig(base(), inputs) as Rendered;
    const [main, dlq] = out.queues.consumers;
    expect(main.queue).toBe('dispute-investigations');
    expect(main.max_concurrency).toBe(3);
    expect(dlq.max_concurrency).toBeUndefined();
  });

  it('supports a custom worker name and model timeout', () => {
    const out = renderDeployConfig(base(), {
      ...inputs,
      workerName: 'bank-resolve',
      aiTimeoutMs: 120000,
    }) as Rendered;
    expect(out.name).toBe('bank-resolve');
    expect(JSON.parse(out.vars.AI_PROFILES)[0].timeout_ms).toBe(120000);
  });
});

describe('prepareDeploy', () => {
  const env = {
    CLOUDFLARE_ACCOUNT_ID: 'acct',
    CLOUDFLARE_API_TOKEN: 'good-token',
    ACCESS_TEAM_DOMAIN: 'https://bank.cloudflareaccess.com',
    ACCESS_AUD: 'aud',
    ADMIN_EMAILS: 'boss@bank.example',
    AI_KEY_HOSTED: 'workers-ai-key',
    SECRETS_MASTER_KEY: 'master-key-of-at-least-thirty-two-characters',
    LEDGER_SIGNING_KEY: 'ledger-key',
    SESSION_SECRET: 'session-secret-of-at-least-thirty-two-characters',
    ADMIN_EMAIL: 'admin@bank.example',
    ADMIN_PASSWORD: 'first-password',
  };

  function run(extra: Record<string, string | undefined> = {}, fake = createFakeCloudflare()) {
    const outDir = mkdtempSync(join(tmpdir(), 'deploy-'));
    const logs: string[] = [];
    return prepareDeploy({
      env: { ...env, ...extra },
      baseConfigPath: BASE_PATH,
      outDir,
      fetch: fake.fetch,
      log: (line) => logs.push(line),
    }).then((result) => ({ result, outDir, logs, fake }));
  }

  it('writes a complete deploy config and a private secrets file', async () => {
    const { result, logs } = await run();
    const config = JSON.parse(readFileSync(result.configPath, 'utf8'));
    expect(config.d1_databases[0].database_id).toMatch(/^d1-/);
    expect(config.vars.ACCESS_TEAM_DOMAIN).toBe('bank.cloudflareaccess.com');
    expect(result.warnings).toEqual([]);
    expect(logs).toContain('Created D1 database trails-db');
    expect(JSON.parse(readFileSync(result.secretsPath!, 'utf8'))).toEqual({
      AI_KEY_HOSTED: 'workers-ai-key',
      SECRETS_MASTER_KEY: 'master-key-of-at-least-thirty-two-characters',
      LEDGER_SIGNING_KEY: 'ledger-key',
      SESSION_SECRET: 'session-secret-of-at-least-thirty-two-characters',
      ADMIN_EMAIL: 'admin@bank.example',
      ADMIN_PASSWORD: 'first-password',
    });
    expect(statSync(result.secretsPath!).mode & 0o077).toBe(0);
    expect(readFileSync(result.configPath, 'utf8')).not.toContain('workers-ai-key');
    expect(readFileSync(result.configPath, 'utf8')).not.toContain('good-token');
  });

  it('is repeatable: the second run reuses the resources', async () => {
    const fake = createFakeCloudflare();
    const first = await run({}, fake);
    const second = await run({}, fake);
    expect(
      JSON.parse(readFileSync(second.result.configPath, 'utf8')).d1_databases[0].database_id,
    ).toBe(JSON.parse(readFileSync(first.result.configPath, 'utf8')).d1_databases[0].database_id);
    expect(second.logs).toContain('All Cloudflare resources already exist');
  });

  it('still produces a safe, locked-down config when Access is not set up yet, and says so', async () => {
    const { result } = await run({
      ACCESS_TEAM_DOMAIN: '',
      ACCESS_AUD: undefined,
      ADMIN_EMAILS: '',
    });
    expect(result.warnings.some((w) => w.includes('Cloudflare Access'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('ADMIN_EMAILS'))).toBe(true);
    const config = JSON.parse(readFileSync(result.configPath, 'utf8'));
    expect(config.vars.AUTH_MODE).toBe('access');
    expect(config.vars.ACCESS_AUD).toBe('');
  });

  it('warns about a missing AI key', async () => {
    const { result } = await run({ AI_KEY_HOSTED: undefined });
    expect(result.warnings.some((w) => w.includes('AI_KEY_HOSTED'))).toBe(true);
  });

  it.each([
    ['SECRETS_MASTER_KEY', 'SECRETS_MASTER_KEY'],
    ['LEDGER_SIGNING_KEY', 'LEDGER_SIGNING_KEY'],
    ['SESSION_SECRET', 'SESSION_SECRET'],
    ['ADMIN_EMAIL', 'ADMIN_EMAIL'],
    ['ADMIN_PASSWORD', 'ADMIN_PASSWORD'],
  ])('warns when %s is missing', async (name, mention) => {
    const { result } = await run({ [name]: undefined });
    expect(result.warnings.some((w) => w.includes(mention))).toBe(true);
  });

  it('writes no secrets file when there are no secrets', async () => {
    const { result } = await run({
      AI_KEY_HOSTED: undefined,
      SECRETS_MASTER_KEY: undefined,
      LEDGER_SIGNING_KEY: undefined,
      SESSION_SECRET: undefined,
      ADMIN_EMAIL: undefined,
      ADMIN_PASSWORD: undefined,
    });
    expect(result.secretsPath).toBeNull();
  });

  it('passes the optional gateway token along as a secret', async () => {
    const { result } = await run({ AI_GATEWAY_AUTH_TOKEN: 'gw' });
    expect(Object.keys(JSON.parse(readFileSync(result.secretsPath!, 'utf8')))).toContain(
      'AI_GATEWAY_AUTH_TOKEN',
    );
  });

  it('refuses to run without credentials', async () => {
    await expect(run({ CLOUDFLARE_API_TOKEN: '' })).rejects.toThrow(
      'CLOUDFLARE_API_TOKEN is not set',
    );
    await expect(run({ CLOUDFLARE_ACCOUNT_ID: undefined })).rejects.toThrow(
      'CLOUDFLARE_ACCOUNT_ID is not set',
    );
  });

  it('fails clearly when the token is wrong, before writing anything', async () => {
    const fake = createFakeCloudflare({ token: 'other' });
    const outDir = mkdtempSync(join(tmpdir(), 'deploy-'));
    writeFileSync(join(outDir, 'keep'), '');
    await expect(
      prepareDeploy({
        env,
        baseConfigPath: BASE_PATH,
        outDir,
        fetch: fake.fetch,
        log: () => undefined,
      }),
    ).rejects.toThrow(/Authentication error/);
    expect(existsSync(join(outDir, 'wrangler.deploy.json'))).toBe(false);
  });

  it('uses supplied ids and skips creating the database and namespace', async () => {
    const { result, fake } = await run({ D1_DATABASE_ID: 'given-d1', KV_NAMESPACE_ID: 'given-kv' });
    const config = JSON.parse(readFileSync(result.configPath, 'utf8'));
    expect(config.d1_databases[0].database_id).toBe('given-d1');
    expect(config.kv_namespaces[0].id).toBe('given-kv');
    expect(fake.calls.some((c) => c.path === '/d1/database')).toBe(false);
  });
});
