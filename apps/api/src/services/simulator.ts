import type { EvidenceEntry } from '../agent/decision';
import { validateEvidence } from '../agent/evidence';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getCaseById } from '../db/repos/cases';
import { getDisputeById } from '../db/repos/disputes';
import { listCompletedForCaseType } from '../db/repos/investigations';
import { listSteps } from '../db/repos/steps';
import { HttpError } from '../errors';
import { decideDisposition, outcomeGuardrailFlags } from '../rules/decide';
import { buildFacts } from '../rules/facts';
import { fxRateMissing, type FxRateTable } from '../rules/fx';
import type { Rule } from '../rules/types';
import { BASE_CURRENCY } from '@trails/shared';
import { getCaseTypeDetail } from './caseTypes';

export interface SimulatorDeps {
  db: Db;
  scope: Scope;
}

export interface SimulateInput {
  draft: {
    rules: Rule[];
    default: { disposition: 'auto_resolve' | 'needs_review'; reason: string };
  };
  limit: number;
  since?: number;
  fxRates?: FxRateTable;
}

interface StoredStep {
  id: string;
  seq: number;
  kind: string;
  toolName: string | null;
  inputJson: string;
  outputJson: string;
}

function storedDecision(
  steps: StoredStep[],
  fallbackOutcome: string,
): { decision: Record<string, unknown>; evidence: EvidenceEntry[] } {
  for (const step of [...steps].reverse()) {
    if (step.kind !== 'model') continue;
    try {
      const output = JSON.parse(step.outputJson) as {
        tool_calls?: { name: string; arguments: unknown }[];
      };
      const submit = output.tool_calls?.find((call) => call.name === 'submit_decision');
      const args = submit?.arguments;
      if (args && typeof args === 'object' && !Array.isArray(args)) {
        const decision = args as Record<string, unknown>;
        const evidence = Array.isArray(decision.evidence)
          ? (decision.evidence as EvidenceEntry[])
          : [];
        return { decision: { ...decision, evidence }, evidence };
      }
    } catch {
      continue;
    }
  }
  return {
    decision: { outcome: fallbackOutcome, confidence: 0, fraud_suspected: false, evidence: [] },
    evidence: [],
  };
}

interface SimulationRow {
  investigation_id: string;
  case_id: string;
  before: { disposition: 'auto_resolve' | 'needs_review'; reason: string };
  after: { disposition: 'auto_resolve' | 'needs_review'; reason: string };
  flipped: boolean;
}

export async function simulateRules(deps: SimulatorDeps, caseTypeId: string, input: SimulateInput) {
  const detail = await getCaseTypeDetail({ ...deps, actor: 'simulator' }, caseTypeId);
  if (!detail.current) throw new HttpError(404, 'not_found', 'That case type has no version.');
  const definition = detail.current.definition;
  const fallbackOutcome =
    definition.fallback_outcome ??
    definition.outcomes.find((o) => !o.auto_eligible)?.key ??
    definition.outcomes[0]!.key;

  const investigations = await listCompletedForCaseType(
    deps.db,
    deps.scope,
    caseTypeId,
    input.since,
    input.limit,
  );

  const rows: SimulationRow[] = [];
  for (const investigation of investigations) {
    const subject = investigation.disputeId
      ? await getDisputeById(deps.db, deps.scope, investigation.disputeId)
      : undefined;
    const caseRow = investigation.caseId
      ? await getCaseById(deps.db, deps.scope, investigation.caseId)
      : undefined;
    if (!subject && !caseRow) continue;
    const caseFields: Record<string, unknown> = subject
      ? {
          transaction_id: subject.transactionId,
          customer_id: subject.customerId,
          amount_minor: subject.amountMinor,
          reason_code: subject.reasonCode,
        }
      : { ...JSON.parse(caseRow!.intakeJson), amount_minor: caseRow!.amountMinor };
    const steps = await listSteps(deps.db, deps.scope, investigation.id);
    const stored = storedDecision(steps, fallbackOutcome);
    const evidence = validateEvidence({ evidence: stored.evidence }, steps, { requirePath: true });
    const currency = caseRow?.currency ?? BASE_CURRENCY;
    const facts = buildFacts({
      caseFields,
      decision: stored.decision,
      evidence,
      steps,
      currency,
      fxRates: input.fxRates ?? {},
    });
    const guardrails = {
      evidence,
      ...outcomeGuardrailFlags(
        definition.outcomes,
        typeof stored.decision.outcome === 'string' ? stored.decision.outcome : '',
      ),
      workspace: { recommendOnly: false, shadow: false },
      requiredTools: [],
      fxRateMissing: fxRateMissing(currency, input.fxRates ?? {}),
    };
    const summarise = (rules: readonly Rule[], fallback: SimulateInput['draft']['default']) => {
      const result = decideDisposition({ rules, default: fallback, facts, guardrails });
      return { disposition: result.disposition, reason: result.reasons[0] ?? fallback.reason };
    };
    const before = summarise(definition.rules, definition.default);
    const after = summarise(input.draft.rules, input.draft.default);
    rows.push({
      investigation_id: investigation.id,
      case_id: (investigation.disputeId ?? investigation.caseId)!,
      before,
      after,
      flipped: before.disposition !== after.disposition,
    });
  }

  const count = (key: 'before' | 'after', disposition: 'auto_resolve' | 'needs_review') =>
    rows.filter((row) => row[key].disposition === disposition).length;
  return {
    considered: investigations.length,
    compared: rows.length,
    skipped: investigations.length - rows.length,
    limit: input.limit,
    flipped: rows.filter((row) => row.flipped).length,
    to_auto_resolve: rows.filter((r) => r.flipped && r.after.disposition === 'auto_resolve').length,
    to_needs_review: rows.filter((r) => r.flipped && r.after.disposition === 'needs_review').length,
    by_disposition: (['auto_resolve', 'needs_review'] as const).map((disposition) => ({
      disposition,
      before: count('before', disposition),
      after: count('after', disposition),
    })),
    rows,
  };
}
