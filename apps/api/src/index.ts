import { createApp } from './app';
import type { AppEnv } from './env';
import { runScheduledProbes } from './health/scheduled';
import { runSealer } from './ledger/scheduled';
import { handleQueue } from './queue/consumer';
import { configureLocalEgress } from './security/egress';

const app = createApp();

export default {
  fetch: app.fetch,
  async queue(batch, env): Promise<void> {
    await handleQueue(batch, env);
  },
  async scheduled(_controller, env, ctx): Promise<void> {
    configureLocalEgress(env);
    ctx.waitUntil(runScheduledProbes(env));
    ctx.waitUntil(runSealer(env));
  },
} satisfies ExportedHandler<AppEnv>;
