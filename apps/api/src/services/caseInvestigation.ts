import type { CaseState, PolicyDisposition } from '@trails/shared';
import { validateEvidence } from '../agent/evidence';
import { composeSystemPrompt, composeUserMessage } from '../agent/composer';
import { buildDecisionSpec } from '../agent/caseTypeDecision';
import { dispositionFor } from '../agent/disputeFlow';
import { createGatewayRuntime, resolveCaseTools } from '../agent/gatewayRuntime';
import { runAgent } from '../agent/loop';
import { recordToolCall } from '../health/record';
import { toolHealthStates } from '../health/probe';
import type { ConfigService } from '../config/service';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import { getCaseById, updateCase } from '../db/repos/cases';
import { getWorkspace } from '../db/repos/workspaces';
import {
  getLatestInvestigationForCase,
  insertInvestigation,
  nextCaseAttempt,
  updateInvestigation,
} from '../db/repos/investigations';
import { listSteps } from '../db/repos/steps';
import type { LLMProvider } from '../ai/provider';
import { emitEvent } from './webhookEvents';
import { proposeActions, inquiryAnswers } from '../actions/executor';
import { pinCaseTypeForInvestigation } from './caseTypes';
import { recordInvestigationCounters, recordQueueError } from './platformCounters';
import { withoutMoneyPromises } from '../agent/customerMessage';
import { assertWorkspaceActive } from './workspaceStatus';

export interface CaseInvestigationDeps {
  db: Db;
  scope: Scope;
  config: ConfigService;
  provider: { profile: { name: string; model: string }; provider: LLMProvider };
  masterKey: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}

export type CaseInvestigationOutcome =
  | { outcome: 'skipped'; reason: 'not_found' | 'not_open' | 'kill_switch' }
  | {
      outcome: 'resolved' | 'needs_review';
      investigationId: string;
      disposition: PolicyDisposition;
    };

const OPEN_STATES: CaseState[] = ['queued', 'investigating'];

export async function investigateCase(
  deps: CaseInvestigationDeps,
  caseId: string,
): Promise<CaseInvestigationOutcome> {
  const { db, scope, config } = deps;
  const now = deps.now ?? Date.now;
  await assertWorkspaceActive(db, scope.workspaceId);
  const startedAt = now();
  const row = await getCaseById(db, scope, caseId);
  if (!row) return { outcome: 'skipped', reason: 'not_found' };
  if (!OPEN_STATES.includes(row.state)) return { outcome: 'skipped', reason: 'not_open' };
  if ((await getWorkspace(db, scope))?.killSwitch) {
    return { outcome: 'skipped', reason: 'kill_switch' };
  }

  await updateCase(db, scope, caseId, { state: 'investigating' }, now());
  try {
    const values = await config.getAll();
    const pinned = await pinCaseTypeForInvestigation({ db, scope }, row.caseTypeVersionId);
    const { resolved } = await resolveCaseTools(db, scope, Object.keys(pinned.toolVersions));
    const facts = JSON.parse(row.intakeJson) as Record<string, unknown>;
    const inquiries = await inquiryAnswers({ db, scope }, caseId, pinned.definition);
    const gatewayFetch = deps.fetch ?? fetch;

    const run = await runAgent({
      db,
      scope,
      provider: deps.provider.provider,
      caseId,
      subject: 'case',
      systemPrompt: composeSystemPrompt(pinned.definition, { maxSteps: values['agent.max_steps'] }),
      userMessage: composeUserMessage(pinned.definition, caseId, facts, inquiries),
      tools: createGatewayRuntime({
        gateway: { db, scope, masterKey: deps.masterKey, fetch: gatewayFetch, now },
        tools: resolved,
        facts,
        onCall: async (record, timeoutMs) => {
          await recordToolCall({ db, scope, now }, record, timeoutMs, 'investigation');
        },
      }),
      decision: buildDecisionSpec(pinned.definition),
      config: { maxSteps: values['agent.max_steps'] },
      profile: deps.provider.profile,
      caseTypeVersionId: pinned.caseTypeVersionId,
      pinnedToolVersions: pinned.toolVersions,
      now,
    });

    const { decision } = run;
    const steps = await listSteps(db, scope, run.investigationId);
    const evidence = validateEvidence(decision, steps, { requirePath: true });
    const requiredTools = await toolHealthStates(
      db,
      scope,
      pinned.definition.tools.filter((t) => t.required).map((t) => t.name),
    );
    const policy = dispositionFor({
      definition: pinned.definition,
      decision,
      evidence,
      steps,
      facts: { ...facts, amount_minor: row.amountMinor ?? facts.amount_minor },
      values,
      currency: row.currency,
      requiredTools,
      inquiries,
    });

    if (policy.sensitive) {
      await updateCase(db, scope, caseId, { sensitive: true, queue: 'compliance' }, now());
    }

    await updateInvestigation(db, scope, run.investigationId, {
      status: 'completed',
      outcomeKey: decision.outcome,
      confidence: decision.confidence,
      riskLevel: decision.risk_level,
      fraudSuspected: decision.fraud_suspected,
      reasoning: decision.reasoning,
      evidenceJson: JSON.stringify(evidence.evidence),
      customerMessage: withoutMoneyPromises(decision.customer_message).message,
      policyDisposition: policy.disposition,
      policyReasonsJson: JSON.stringify(policy.reasons),
      evidenceValid: evidence.valid,
      finishedAt: now(),
    });

    await recordInvestigationCounters(
      { db, scope, now },
      { tokens: run.tokensIn + run.tokensOut, latencyMs: now() - startedAt },
    );
    await emitEvent(
      { db, scope, masterKey: deps.masterKey, fetch: deps.fetch, now },
      {
        type: 'case.decided',
        caseId,
        data: {
          outcome: decision.outcome,
          confidence: decision.confidence,
          disposition: policy.disposition,
        },
      },
    );

    if (pinned.definition.actions.some((a) => a.on_outcome === decision.outcome)) {
      await proposeActions(
        { db, scope, masterKey: deps.masterKey, fetch: deps.fetch, now },
        {
          caseId,
          investigationId: run.investigationId,
          outcome: decision.outcome,
          definition: pinned.definition,
          facts,
          steps,
          disposition: policy.disposition,
          evidenceValid: evidence.valid,
          requiredToolRed: requiredTools.some((t) => t.health === 'red'),
          amountMinor: row.amountMinor,
          currency: row.currency,
          fxRates: values['policy.fx_rates'],
        },
      );
      const settled = await getCaseById(db, scope, caseId);
      if (settled && OPEN_STATES.includes(settled.state)) {
        await updateCase(db, scope, caseId, { state: 'awaiting_review' }, now());
      }
      return {
        outcome: settled?.state === 'resolved' ? 'resolved' : 'needs_review',
        investigationId: run.investigationId,
        disposition: policy.disposition,
      };
    }

    const resolvedNow = policy.disposition === 'auto_resolve';
    await updateCase(
      db,
      scope,
      caseId,
      resolvedNow
        ? { state: 'resolved', resolvedBy: 'agent', resolvedAt: now() }
        : { state: 'awaiting_review' },
      now(),
    );
    if (resolvedNow) {
      await emitEvent(
        { db, scope, masterKey: deps.masterKey, fetch: deps.fetch, now },
        { type: 'case.resolved', caseId, data: { resolved_by: 'agent' } },
      );
    }
    return {
      outcome: resolvedNow ? 'resolved' : 'needs_review',
      investigationId: run.investigationId,
      disposition: policy.disposition,
    };
  } catch (error) {
    const latest = await getLatestInvestigationForCase(db, scope, caseId).catch(() => undefined);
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

export async function failExhaustedCase(db: Db, scope: Scope, caseId: string, now: () => number) {
  await recordQueueError({ db, scope, now });
  const row = await getCaseById(db, scope, caseId);
  if (!row || row.state === 'resolved' || row.state === 'rejected') return;

  const latest = await getLatestInvestigationForCase(db, scope, caseId);
  if (!latest) {
    await insertInvestigation(db, scope, {
      id: newId('inv_', now()),
      caseId,
      attempt: await nextCaseAttempt(db, scope, caseId),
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
  await updateCase(db, scope, caseId, { state: 'failed' }, now());
}
