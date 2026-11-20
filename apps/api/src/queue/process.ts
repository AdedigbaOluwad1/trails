import type { DisputeStatus } from '@trails/shared';
import { caseFileKey, writeCaseFile } from '../agent/caseFile';
import { appendStep } from '../ledger/writer';
import { ExecutionError, executeResolution } from '../agent/executor';
import { validateEvidence } from '../agent/evidence';
import { toolHealthStates } from '../health/probe';
import { dispositionFor, meaningOf, prepareDisputeInvestigation } from '../agent/disputeFlow';
import { runAgent } from '../agent/loop';
import { getActiveProvider } from '../ai/profiles';
import type { LLMProvider } from '../ai/provider';
import type { ConfigService } from '../config/service';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import type { AppEnv } from '../env';
import { getDisputeById, updateDispute } from '../db/repos/disputes';
import { getLatestInvestigation, updateInvestigation } from '../db/repos/investigations';
import { getLastStep, listSteps } from '../db/repos/steps';
import { withoutMoneyPromises } from '../agent/customerMessage';
import { investigateCase, type CaseInvestigationOutcome } from '../services/caseInvestigation';

export interface ProviderHandle {
  profile: { name: string; model: string };
  provider: LLMProvider;
}

export interface ProcessDeps {
  env: AppEnv;
  db: Db;
  scope: Scope;
  config: ConfigService;
  getProvider?: (activeProfileName: string) => Promise<ProviderHandle>;
  fetch?: typeof fetch;
  now?: () => number;
}

export type ProcessOutcome =
  | { outcome: 'skipped'; reason: 'not_found' | 'not_open' }
  | { outcome: 'resolved' | 'awaiting_review'; investigationId: string };

const OPEN_STATUSES: DisputeStatus[] = ['queued', 'investigating'];

function log(entry: Record<string, unknown>) {
  console.log(JSON.stringify({ level: 'info', ...entry }));
}

export async function processDispute(
  deps: ProcessDeps,
  disputeId: string,
): Promise<ProcessOutcome> {
  const { db, env, config, scope } = deps;
  const now = deps.now ?? Date.now;

  const dispute = await getDisputeById(db, scope, disputeId);
  if (!dispute) return { outcome: 'skipped', reason: 'not_found' };
  if (!OPEN_STATUSES.includes(dispute.status)) return { outcome: 'skipped', reason: 'not_open' };

  const started = now();
  await updateDispute(db, scope, disputeId, { status: 'investigating' }, now());

  try {
    const values = await config.getAll();
    const handle = await (deps.getProvider ?? defaultProvider(deps))(values['ai.active_profile']);

    const prepared = await prepareDisputeInvestigation({
      db,
      scope,
      disputeId,
      dispute: {
        transactionId: dispute.transactionId,
        customerId: dispute.customerId,
        reasonCode: dispute.reasonCode,
        amountMinor: dispute.amountMinor,
        customerNotes: dispute.customerNotes,
      },
      maxSteps: values['agent.max_steps'],
      masterKey: env.SECRETS_MASTER_KEY,
      fetch: deps.fetch,
      now,
    });
    const run = await runAgent({
      db,
      scope,
      provider: handle.provider,
      caseId: disputeId,
      systemPrompt: prepared.systemPrompt,
      userMessage: prepared.userMessage,
      tools: prepared.tools,
      decision: prepared.decision,
      config: { maxSteps: values['agent.max_steps'] },
      profile: handle.profile,
      caseTypeVersionId: prepared.caseTypeVersionId,
      pinnedToolVersions: prepared.pinnedToolVersions,
      now,
    });

    const { decision } = run;
    const meaning = meaningOf(decision.outcome);
    const steps = await listSteps(db, scope, run.investigationId);
    const evidence = validateEvidence(decision, steps, { requirePath: true });
    const requiredTools = await toolHealthStates(
      db,
      scope,
      prepared.definition.tools.filter((t) => t.required).map((t) => t.name),
    );
    const policy = dispositionFor({
      definition: prepared.definition,
      decision,
      evidence,
      steps,
      facts: prepared.facts,
      values,
      requiredTools,
    });

    await updateInvestigation(db, scope, run.investigationId, {
      status: 'completed',
      outcome: meaning.agent,
      confidence: decision.confidence,
      riskLevel: decision.risk_level,
      fraudSuspected: decision.fraud_suspected,
      recommendedAction: meaning.action,
      reasoning: decision.reasoning,
      evidenceJson: JSON.stringify(evidence.evidence),
      customerMessage: withoutMoneyPromises(decision.customer_message).message,
      policyDisposition: policy.disposition,
      policyReasonsJson: JSON.stringify(policy.reasons),
      evidenceValid: evidence.valid,
      finishedAt: now(),
    });
    await updateDispute(db, scope, disputeId, { classifiedType: meaning.classified }, now());

    let finalStatus: 'resolved' | 'awaiting_review' = 'awaiting_review';
    const action = meaning.action;

    if (
      policy.disposition === 'auto_resolve' &&
      (action === 'reverse_debit' || action === 'refund_duplicate')
    ) {
      try {
        const executed = await executeResolution({
          db,
          scope,
          disputeId,
          action,
          actor: 'agent',
          duplicateWindowMinutes: values['agent.duplicate_window_minutes'],
          now: now(),
        });
        finalStatus = executed.status === 'rejected' ? 'awaiting_review' : 'resolved';
      } catch (error) {
        if (!(error instanceof ExecutionError)) throw error;
        await appendStep(
          db,
          scope,
          {
            investigationId: run.investigationId,
            kind: 'system',
            input: { event: 'execution_blocked', code: error.code },
            output: { message: error.message },
          },
          { now },
        );
        const last = await getLastStep(db, scope, run.investigationId);
        await updateInvestigation(db, scope, run.investigationId, {
          policyDisposition: 'needs_review',
          policyReasonsJson: JSON.stringify([...policy.reasons, 'execution_blocked']),
          stepsCount: last?.seq ?? run.stepsCount,
        });
      }
    }

    if (finalStatus === 'awaiting_review') {
      await updateDispute(db, scope, disputeId, { status: 'awaiting_review' }, now());
    }

    try {
      await writeCaseFile(env.EVIDENCE, db, scope, disputeId, {
        now: now(),
        aiProfilesJson: env.AI_PROFILES,
      });
    } catch {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'case_file_write_failed',
          dispute_id: disputeId,
          key: caseFileKey(scope, disputeId),
        }),
      );
    }

    log({
      msg: 'investigation_finished',
      dispute_id: disputeId,
      investigation_id: run.investigationId,
      status: finalStatus,
      source: run.source,
      steps: run.stepsCount,
      duration_ms: now() - started,
    });
    return { outcome: finalStatus, investigationId: run.investigationId };
  } catch (error) {
    const latest = await getLatestInvestigation(db, scope, disputeId).catch(() => undefined);
    if (latest?.status === 'running') {
      await updateInvestigation(db, scope, latest.id, {
        status: 'failed',
        error: 'Investigation failed',
        finishedAt: now(),
      }).catch(() => undefined);
    }
    throw error;
  }
}

function defaultProvider(deps: ProcessDeps) {
  return async (activeName: string): Promise<ProviderHandle> => {
    const { profile, provider } = await getActiveProvider(deps.env, activeName, {
      fetch: deps.fetch,
    });
    return { profile: { name: profile.name, model: profile.model }, provider };
  };
}

export async function processCase(
  deps: ProcessDeps,
  caseId: string,
): Promise<CaseInvestigationOutcome> {
  const values = await deps.config.getAll();
  const provider = await (deps.getProvider ?? defaultProvider(deps))(values['ai.active_profile']);
  return investigateCase(
    {
      db: deps.db,
      scope: deps.scope,
      config: deps.config,
      provider,
      masterKey: deps.env.SECRETS_MASTER_KEY,
      fetch: deps.fetch,
      now: deps.now,
    },
    caseId,
  );
}
