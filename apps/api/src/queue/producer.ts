import type { ConfigService } from '../config/service';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { updateDispute } from '../db/repos/disputes';
import type { AppEnv } from '../env';
import type { InvestigationMessage } from './names';
import { createLimiter } from './limiter';
import { processDispute } from './process';

export const INLINE_CONCURRENCY = 3;
const inlineLimiter = createLimiter(INLINE_CONCURRENCY);

export interface EnqueueRuntime {
  db: Db;
  config: ConfigService;
  ctx?: { waitUntil(promise: Promise<unknown>): void };
  fetch?: typeof fetch;
}

export async function runInline(
  env: AppEnv,
  scope: Scope,
  runtime: EnqueueRuntime,
  disputeId: string,
) {
  try {
    await inlineLimiter(() =>
      processDispute(
        { env, db: runtime.db, scope, config: runtime.config, fetch: runtime.fetch },
        disputeId,
      ),
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'inline_investigation_failed',
        dispute_id: disputeId,
        error: error instanceof Error ? error.name : 'unknown',
      }),
    );
    await updateDispute(runtime.db, scope, disputeId, { status: 'failed' }, Date.now()).catch(
      () => undefined,
    );
  }
}

export async function enqueueInvestigation(
  env: AppEnv,
  scope: Scope,
  disputeId: string,
  runtime: EnqueueRuntime,
): Promise<void> {
  if (env.INVESTIGATE_INLINE === 'true') {
    const job = runInline(env, scope, runtime, disputeId);
    if (runtime.ctx) runtime.ctx.waitUntil(job);
    else void job;
    return;
  }
  const message: InvestigationMessage = { workspaceId: scope.workspaceId, disputeId };
  await env.INVESTIGATIONS.send(message);
}
