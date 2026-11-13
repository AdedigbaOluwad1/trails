import { createApp } from './app';
import type { AppEnv } from './env';
import { runScheduledProbes } from './health/scheduled';
import { runSealer } from './ledger/scheduled';
import { configureLive } from './live/publish';
import { handleQueue } from './queue/consumer';
import { configureLocalEgress } from './security/egress';

export { LiveHub } from './live/hub';

const app = createApp();

export default {
  fetch: app.fetch,
  async queue(batch, env): Promise<void> {
    configureLive(env);
    await handleQueue(batch, env);
  },
  async scheduled(_controller, env, ctx): Promise<void> {
    configureLocalEgress(env);
    configureLive(env);
    ctx.waitUntil(runScheduledProbes(env));
    ctx.waitUntil(runSealer(env));
  },
} satisfies ExportedHandler<AppEnv>;
