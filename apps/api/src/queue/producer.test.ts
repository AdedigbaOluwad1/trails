import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { ConfigService } from '../config/service';
import { getDisputeById } from '../db/repos/disputes';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { addDispute, addTransaction, seedBase } from '../test/fixtures';
import { enqueueInvestigation } from './producer';

let db: ReturnType<typeof createTestDb>['db'];
let config: ConfigService;

beforeEach(() => {
  ({ db } = createTestDb());
  seedBase(db);
  addTransaction(db, 'txn_1');
  addDispute(db, 'dsp_1', 'txn_1');
  config = new ConfigService({
    db,
    scope: DEMO_SCOPE,
    kv: createFakeKv().kv,
    aiActiveProfileFallback: 'ghost',
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('enqueueInvestigation', () => {
  it('sends a message to the queue when inline mode is off', async () => {
    const send = vi.fn(async () => undefined);
    const env = { INVESTIGATE_INLINE: 'false', INVESTIGATIONS: { send } } as unknown as AppEnv;
    await enqueueInvestigation(env, DEMO_SCOPE, 'dsp_1', { db, config });
    expect(send).toHaveBeenCalledWith({ workspaceId: 'ws_demo', disputeId: 'dsp_1' });
  });

  it('runs the investigation through waitUntil in inline mode instead of the queue', async () => {
    const send = vi.fn();
    const waitUntil = vi.fn();
    const env = {
      INVESTIGATE_INLINE: 'true',
      INVESTIGATIONS: { send },
      EVIDENCE: createFakeR2().bucket,
      AI_PROFILES: '[]',
    } as unknown as AppEnv;
    await enqueueInvestigation(env, DEMO_SCOPE, 'dsp_1', { db, config, ctx: { waitUntil } });
    expect(send).not.toHaveBeenCalled();
    expect(waitUntil).toHaveBeenCalledOnce();
    await waitUntil.mock.calls[0]![0];
  });

  it('marks the dispute failed when an inline investigation throws', async () => {
    const waitUntil = vi.fn();
    const env = {
      INVESTIGATE_INLINE: 'true',
      EVIDENCE: createFakeR2().bucket,
      AI_PROFILES: '[]',
    } as unknown as AppEnv;
    await enqueueInvestigation(env, DEMO_SCOPE, 'dsp_1', { db, config, ctx: { waitUntil } });
    await waitUntil.mock.calls[0]![0];
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('failed');
  });

  it('lets a rejected queue send surface to the caller', async () => {
    const env = {
      INVESTIGATE_INLINE: 'false',
      INVESTIGATIONS: {
        send: async () => {
          throw new Error('queue down');
        },
      },
    } as unknown as AppEnv;
    await expect(enqueueInvestigation(env, DEMO_SCOPE, 'dsp_1', { db, config })).rejects.toThrow(
      'queue down',
    );
  });
});

describe('POST /disputes enqueues', () => {
  function post(enqueue: (id: string) => Promise<void>) {
    addTransaction(db, 'txn_2');
    const env = {
      AUTH_MODE: 'dev',
      CACHE: createFakeKv().kv,
      EVIDENCE: createFakeR2().bucket,
      AI_PROFILES: '[]',
    } as unknown as AppEnv;
    return createApp({ db, enqueue }).request(
      '/api/v1/disputes',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transaction_id: 'txn_2', reason_code: 'other' }),
      },
      env,
    );
  }

  it('enqueues the new dispute id', async () => {
    const enqueue = vi.fn(async () => undefined);
    const res = await post(enqueue);
    const body = (await res.json()) as { id: string; status: string };
    expect(res.status).toBe(201);
    expect(enqueue).toHaveBeenCalledWith(body.id);
    expect(body.status).toBe('queued');
  });

  it('still returns the dispute, marked failed, when enqueueing fails', async () => {
    const res = await post(async () => {
      throw new Error('queue down');
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; status: string };
    expect(body.status).toBe('failed');
    expect((await getDisputeById(db, DEMO_SCOPE, body.id))!.status).toBe('failed');
  });
});
