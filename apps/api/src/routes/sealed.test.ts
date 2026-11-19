import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { ledgerEntries } from '../db/schema';
import type { AppEnv } from '../env';
import { resetDeploymentRecord } from '../security/deploymentRecord';
import { configureEgress } from '../security/egress';
import { seedDatabase } from '../seed';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const PROFILES = JSON.stringify([
  {
    name: 'hosted',
    label: 'Hosted',
    kind: 'hosted',
    base_url: 'https://gateway.ai.cloudflare.com/v1/acct/gw/compat',
    model: 'big',
  },
  {
    name: 'onprem',
    label: 'On-premise',
    kind: 'onprem',
    base_url: 'http://ollama:11434/v1',
    model: 'qwen',
  },
]);

let db: ReturnType<typeof createTestDb>['db'];

function call(path: string, mode: 'hosted' | 'sealed', init: RequestInit = {}) {
  const env = {
    AUTH_MODE: 'dev',
    TRAILS_MODE: mode === 'sealed' ? 'sealed' : undefined,
    AI_PROFILES: PROFILES,
    AI_ACTIVE_PROFILE: 'onprem',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
  } as unknown as AppEnv;
  return createApp({ db, enqueue: async () => undefined }).request(`/api/v1${path}`, init, env);
}

const selectProfile = (name: string, mode: 'hosted' | 'sealed') =>
  call('/config', mode, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ 'ai.active_profile': name }),
  });

beforeEach(async () => {
  ({ db } = createTestDb());
  await seedDatabase(db, { seed: 1, now: Date.UTC(2026, 10, 19) });
  resetDeploymentRecord();
});

afterEach(() => {
  configureEgress({});
  resetDeploymentRecord();
});

describe('sealed deployments', () => {
  it('tell the dashboard which mode they run in', async () => {
    expect((await (await call('/session', 'hosted')).json()) as object).toMatchObject({
      deployment_mode: 'hosted',
    });
    expect((await (await call('/session', 'sealed')).json()) as object).toMatchObject({
      deployment_mode: 'sealed',
    });
  });

  it('refuse a model profile outside the tenant network', async () => {
    expect((await selectProfile('hosted', 'hosted')).status).toBe(200);
    const refused = await selectProfile('hosted', 'sealed');
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain('outside_tenant_network');
    expect((await selectProfile('onprem', 'sealed')).status).toBe(200);
    const tested = await call('/config/ai-profiles/hosted/test', 'sealed', { method: 'POST' });
    expect(tested.status).toBe(409);
  });

  it('write the mode to the ledger once per process and workspace', async () => {
    const sealedEntries = async () =>
      (await db.select().from(ledgerEntries)).filter((row) =>
        (row.outputJson ?? '').includes('"deployment_mode":"sealed"'),
      );
    await call('/session', 'hosted');
    expect(await sealedEntries()).toHaveLength(0);
    await call('/session', 'sealed');
    await call('/config', 'sealed');
    expect(await sealedEntries()).toHaveLength(1);
  });
});
