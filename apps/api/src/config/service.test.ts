import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeKv, createTestDb } from '../test/db';
import { configCacheKey, ConfigService, ConfigValidationError } from './service';

describe('ConfigService', () => {
  let db: ReturnType<typeof createTestDb>['db'];
  let sqlite: ReturnType<typeof createTestDb>['sqlite'];
  let fake: ReturnType<typeof createFakeKv>;
  let clock: number;
  let service: ConfigService;

  beforeEach(() => {
    ({ db, sqlite } = createTestDb());
    fake = createFakeKv();
    clock = 1_000_000;
    service = new ConfigService({
      db,
      scope: DEMO_SCOPE,
      kv: fake.kv,
      aiActiveProfileFallback: 'onprem',
      now: () => clock,
    });
  });

  it('returns the spec defaults when nothing is stored', async () => {
    const all = await service.getAll();
    expect(all).toEqual({
      'policy.confidence_threshold': 0.9,
      'policy.value_cap_minor': 5_000_000,
      'policy.fx_rates': {},
      'policy.auto_types': ['failed_transfer_debit', 'duplicate_charge'],
      'policy.review_types': ['unauthorised_payment', 'merchant_non_delivery'],
      'policy.min_evidence_for_auto': 2,
      'policy.execution_mode': 'execute',
      'agent.max_steps': 8,
      'agent.duplicate_window_minutes': 10,
      'ai.active_profile': 'onprem',
    });
  });

  it('stores updates, validates per key and returns the merged values', async () => {
    const next = await service.update({ 'policy.confidence_threshold': 0.8 }, 'dev@local');
    expect(next['policy.confidence_threshold']).toBe(0.8);
    expect(next['agent.max_steps']).toBe(8);
  });

  it('rejects unknown keys and invalid values without writing anything', async () => {
    const attempt = service.update(
      { 'policy.confidence_threshold': 1.5, 'nope.key': 1, 'agent.max_steps': 4 },
      'dev@local',
    );
    await expect(attempt).rejects.toBeInstanceOf(ConfigValidationError);
    await expect(attempt).rejects.toMatchObject({
      issues: [
        expect.objectContaining({ key: 'policy.confidence_threshold' }),
        { key: 'nope.key', message: 'Unknown config key' },
      ],
    });
    expect(await service.get('agent.max_steps')).toBe(8);
  });

  it('serves from the KV cache within 30 seconds and reloads after', async () => {
    await service.getAll();
    sqlite
      .prepare(
        `insert into config (key, value_json, updated_at, updated_by) values ('agent.max_steps', '3', 1, 'x') on conflict(workspace_id, key) do update set value_json = '3'`,
      )
      .run();

    clock += 29_000;
    expect(await service.get('agent.max_steps')).toBe(8);

    clock += 2_000;
    expect(await service.get('agent.max_steps')).toBe(3);
  });

  it('invalidates the cache on write', async () => {
    await service.getAll();
    await service.update({ 'agent.max_steps': 5 }, 'dev@local');
    expect(await service.get('agent.max_steps')).toBe(5);
    expect(fake.store.has(configCacheKey(DEMO_SCOPE))).toBe(true);
  });

  it('ignores stored values that no longer validate', async () => {
    sqlite
      .prepare(
        `insert into config (key, value_json, updated_at, updated_by) values ('agent.max_steps', '"many"', 1, 'x')`,
      )
      .run();
    sqlite
      .prepare(
        `insert into config (key, value_json, updated_at, updated_by) values ('agent.duplicate_window_minutes', 'not json', 1, 'x')`,
      )
      .run();
    expect(await service.get('agent.max_steps')).toBe(8);
    expect(await service.get('agent.duplicate_window_minutes')).toBe(10);
  });
});
