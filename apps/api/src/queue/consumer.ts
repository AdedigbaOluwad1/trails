import { z } from '@hono/zod-openapi';
import { ConfigService } from '../config/service';
import { createDb, type Db } from '../db/client';
import type { AppEnv } from '../env';
import { getDisputeById, updateDispute } from '../db/repos/disputes';
import {
  getLatestInvestigation,
  insertInvestigation,
  nextAttempt,
  updateInvestigation,
} from '../db/repos/investigations';
import { newId } from '../db/ids';
import { INVESTIGATION_DLQ, INVESTIGATION_QUEUE } from './names';
import { processDispute, type ProcessDeps } from './process';

const messageSchema = z.object({ disputeId: z.string().min(1).max(64) });
const RETRY_DELAY_SECONDS = 5;

export type ConsumerDeps = Partial<
  Pick<ProcessDeps, 'db' | 'config' | 'getProvider' | 'fetch' | 'now'>
>;

function logEvent(level: 'info' | 'error', entry: Record<string, unknown>) {
  const line = JSON.stringify({ level, ...entry });
  if (level === 'error') console.error(line);
  else console.log(line);
}

function buildDeps(env: AppEnv, deps: ConsumerDeps): ProcessDeps {
  const db = deps.db ?? createDb(env.DB);
  const config =
    deps.config ??
    new ConfigService({ db, kv: env.CACHE, aiActiveProfileFallback: env.AI_ACTIVE_PROFILE });
  return { env, db, config, getProvider: deps.getProvider, fetch: deps.fetch, now: deps.now };
}

export async function handleQueue(
  batch: MessageBatch<unknown>,
  env: AppEnv,
  deps: ConsumerDeps = {},
): Promise<void> {
  const processDeps = buildDeps(env, deps);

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
      const { disputeId } = parsed.data;
      try {
        if (isDlq)
          await failExhaustedDispute(processDeps.db, disputeId, processDeps.now ?? Date.now);
        else await processDispute(processDeps, disputeId);
        message.ack();
      } catch (error) {
        logEvent('error', {
          msg: isDlq ? 'dlq_handling_failed' : 'investigation_failed',
          dispute_id: disputeId,
          attempts: message.attempts,
          error: error instanceof Error ? error.name : 'unknown',
        });
        message.retry({ delaySeconds: RETRY_DELAY_SECONDS * Math.max(1, message.attempts) });
      }
    }),
  );
}

export async function failExhaustedDispute(db: Db, disputeId: string, now: () => number) {
  const dispute = await getDisputeById(db, disputeId);
  if (!dispute || dispute.status === 'resolved' || dispute.status === 'rejected') return;

  const latest = await getLatestInvestigation(db, disputeId);
  if (!latest) {
    await insertInvestigation(db, {
      id: newId('inv_', now()),
      disputeId,
      attempt: await nextAttempt(db, disputeId),
      status: 'failed',
      profile: 'none',
      model: 'none',
      error: 'The investigation could not be started. Check the service logs.',
      startedAt: now(),
      finishedAt: now(),
    });
  } else if (latest.status === 'running') {
    await updateInvestigation(db, latest.id, {
      status: 'failed',
      error: 'Retries were exhausted before the investigation finished.',
      finishedAt: now(),
    });
  }
  await updateDispute(db, disputeId, { status: 'failed' }, now());
}
