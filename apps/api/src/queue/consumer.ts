import { z } from '@hono/zod-openapi';
import { DEMO_WORKSPACE_ID } from '@trails/shared';
import { ConfigService } from '../config/service';
import { createDb, type Db } from '../db/client';
import { scopeFor, type Scope } from '../db/scope';
import type { AppEnv } from '../env';
import { getDisputeById, updateDispute } from '../db/repos/disputes';
import {
  getLatestInvestigation,
  insertInvestigation,
  nextAttempt,
  updateInvestigation,
} from '../db/repos/investigations';
import { newId } from '../db/ids';
import { configureLocalEgress } from '../security/egress';
import { INVESTIGATION_DLQ, INVESTIGATION_QUEUE } from './names';
import { failExhaustedCase } from '../services/caseInvestigation';
import { processCase, processDispute, type ProcessDeps } from './process';

const messageSchema = z.object({
  workspaceId: z.string().min(1).max(64).default(DEMO_WORKSPACE_ID),
  disputeId: z.string().min(1).max(64).optional(),
  caseId: z.string().min(1).max(64).optional(),
});
const RETRY_DELAY_SECONDS = 5;

export type ConsumerDeps = Partial<
  Pick<ProcessDeps, 'db' | 'config' | 'getProvider' | 'fetch' | 'now'>
>;

function logEvent(level: 'info' | 'error', entry: Record<string, unknown>) {
  const line = JSON.stringify({ level, ...entry });
  if (level === 'error') console.error(line);
  else console.log(line);
}

function buildDeps(env: AppEnv, deps: ConsumerDeps, scope: Scope): ProcessDeps {
  const db = deps.db ?? createDb(env.DB);
  const config =
    deps.config ??
    new ConfigService({
      db,
      scope,
      kv: env.CACHE,
      aiActiveProfileFallback: env.AI_ACTIVE_PROFILE,
    });
  return {
    env,
    db,
    scope,
    config,
    getProvider: deps.getProvider,
    fetch: deps.fetch,
    now: deps.now,
  };
}

export async function handleQueue(
  batch: MessageBatch<unknown>,
  env: AppEnv,
  deps: ConsumerDeps = {},
): Promise<void> {
  configureLocalEgress(env);
  if (batch.queue !== INVESTIGATION_QUEUE && batch.queue !== INVESTIGATION_DLQ) {
    logEvent('error', { msg: 'unknown_queue', queue: batch.queue });
    batch.ackAll();
    return;
  }
  const isDlq = batch.queue === INVESTIGATION_DLQ;

  await Promise.allSettled(
    batch.messages.map(async (message) => {
      const parsed = messageSchema.safeParse(message.body);
      if (!parsed.success) {
        logEvent('error', { msg: 'invalid_queue_message', queue: batch.queue });
        message.ack();
        return;
      }
      const { disputeId, caseId } = parsed.data;
      if (!disputeId === !caseId) {
        logEvent('error', { msg: 'invalid_queue_message', queue: batch.queue });
        message.ack();
        return;
      }
      const scope = scopeFor(parsed.data.workspaceId);
      const processDeps = buildDeps(env, deps, scope);
      try {
        const clock = processDeps.now ?? Date.now;
        if (caseId) {
          if (isDlq) await failExhaustedCase(processDeps.db, scope, caseId, clock);
          else await processCase(processDeps, caseId);
        } else if (isDlq) {
          await failExhaustedDispute(processDeps.db, scope, disputeId!, clock);
        } else {
          await processDispute(processDeps, disputeId!);
        }
        message.ack();
      } catch (error) {
        logEvent('error', {
          msg: isDlq ? 'dlq_handling_failed' : 'investigation_failed',
          ...(caseId ? { case_id: caseId } : { dispute_id: disputeId }),
          attempts: message.attempts,
          error: error instanceof Error ? error.name : 'unknown',
        });
        message.retry({ delaySeconds: RETRY_DELAY_SECONDS * Math.max(1, message.attempts) });
      }
    }),
  );
}

export async function failExhaustedDispute(
  db: Db,
  scope: Scope,
  disputeId: string,
  now: () => number,
) {
  const dispute = await getDisputeById(db, scope, disputeId);
  if (!dispute || dispute.status === 'resolved' || dispute.status === 'rejected') return;

  const latest = await getLatestInvestigation(db, scope, disputeId);
  if (!latest) {
    await insertInvestigation(db, scope, {
      id: newId('inv_', now()),
      disputeId,
      attempt: await nextAttempt(db, scope, disputeId),
      status: 'failed',
      profile: 'none',
      model: 'none',
      error: 'The investigation could not be started. Check the service logs.',
      startedAt: now(),
      finishedAt: now(),
    });
  } else if (latest.status === 'running') {
    await updateInvestigation(db, scope, latest.id, {
      status: 'failed',
      error: 'Retries were exhausted before the investigation finished.',
      finishedAt: now(),
    });
  }
  await updateDispute(db, scope, disputeId, { status: 'failed' }, now());
}
