import { createApp } from './app';
import type { AppEnv } from './env';
import { handleQueue } from './queue/consumer';

const app = createApp();

export default {
  fetch: app.fetch,
  async queue(batch, env): Promise<void> {
    await handleQueue(batch, env);
  },
} satisfies ExportedHandler<AppEnv>;
