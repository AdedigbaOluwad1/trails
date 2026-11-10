import { createApp } from './app';
import type { AppEnv } from './env';
import { runScheduledProbes } from './health/scheduled';
import { handleQueue } from './queue/consumer';

const app = createApp();

export default {
  fetch: app.fetch,
  async queue(batch, env): Promise<void> {
    await handleQueue(batch, env);
  },
  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(runScheduledProbes(env));
  },
} satisfies ExportedHandler<AppEnv>;
