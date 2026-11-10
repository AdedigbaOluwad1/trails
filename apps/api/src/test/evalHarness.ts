import { createApp } from '../app';
import { DEMO_SCOPE } from '../db/scope';
import { ConfigService } from '../config/service';
import type { AppEnv } from '../env';
import type { AuthUser } from '../types';
import { processDispute } from '../queue/process';
import { generateSeed, seedDatabase } from '../seed';
import { createExpectedAnswerProvider } from './perfectProvider';
import { createFakeKv, createFakeR2, createTestDb } from './db';

export const EVAL_NOW = Date.UTC(2026, 9, 10, 12);

const PROFILES = JSON.stringify([
  {
    name: 'hosted',
    label: 'Hosted',
    kind: 'hosted',
    base_url: 'https://h.example/v1',
    model: 'big-model',
  },
  {
    name: 'onprem',
    label: 'On-premise',
    kind: 'onprem',
    base_url: 'http://localhost:1/v1',
    model: 'small-model',
  },
]);

export async function createEvalHarness(
  options: {
    vary?: Parameters<typeof createExpectedAnswerProvider>[1];
    devUser?: AuthUser;
  } = {},
) {
  const { db, sqlite } = createTestDb();
  const data = generateSeed({ seed: 1, now: EVAL_NOW });
  await seedDatabase(db, { seed: 1, now: EVAL_NOW });
  const r2 = createFakeR2();
  const kv = createFakeKv();
  const env = {
    AUTH_MODE: 'dev',
    CACHE: kv.kv,
    EVIDENCE: r2.bucket,
    AI_PROFILES: PROFILES,
    AI_ACTIVE_PROFILE: 'onprem',
  } as unknown as AppEnv;
  const config = new ConfigService({
    db,
    scope: DEMO_SCOPE,
    kv: kv.kv,
    aiActiveProfileFallback: 'onprem',
  });
  const provider = createExpectedAnswerProvider(data, options.vary);
  const profilesUsed: string[] = [];

  const app = createApp({
    db,
    devUser: options.devUser,
    enqueue: async (id) => {
      await processDispute(
        {
          env,
          db,
          scope: DEMO_SCOPE,
          config,
          now: () => EVAL_NOW,
          getProvider: async (name) => {
            profilesUsed.push(name);
            return { profile: { name, model: `${name}-model` }, provider };
          },
        },
        id,
      );
    },
  });

  const fetchViaApp = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    return app.request(`${url.pathname}${url.search}`, init, env);
  }) as typeof fetch;

  return { db, sqlite, data, app, env, config, fetchViaApp, profilesUsed };
}
