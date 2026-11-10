import type { ClassifiedType, DisputeStatus, PolicyDisposition } from '@trails/shared';
import { percentile } from './metrics';

export interface EvalSourceRow {
  demoCaseId: string;
  reasonCode: string;
  expectedType: ClassifiedType;
  expectedDisposition: PolicyDisposition;
  disputeId: string;
  disputeStatus: DisputeStatus;
  classifiedType: ClassifiedType | null;
  investigationStatus: 'running' | 'completed' | 'failed' | null;
  policyDisposition: PolicyDisposition | null;
  evidenceValid: boolean | null;
  profile: string | null;
  model: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export function scenarioOf(reasonCode: string, expectedType: ClassifiedType): string {
  switch (reasonCode) {
    case 'failed_transfer':
      return 'failed_transfer';
    case 'duplicate':
      return 'duplicate_charge';
    case 'not_delivered':
      return 'non_delivery';
    case 'unauthorised':
      return expectedType === 'legitimate_transaction' ? 'legitimate' : 'unauthorised';
    default:
      return 'other';
  }
}

function ratio(numerator: number, denominator: number) {
  return denominator === 0 ? 0 : numerator / denominator;
}

export function buildEvalReport(sourceRows: EvalSourceRow[], totalCases: number) {
  const rows = sourceRows.map((row) => {
    const finished = row.investigationStatus === 'completed';
    const failed = row.disputeStatus === 'failed' || row.investigationStatus === 'failed';
    const pending = !finished && !failed;
    const actualType = finished ? row.classifiedType : null;
    const actualDisposition = finished ? row.policyDisposition : null;
    const typeMatch = actualType === row.expectedType;
    const dispositionMatch = actualDisposition === row.expectedDisposition;
    return {
      demo_case_id: row.demoCaseId,
      dispute_id: row.disputeId,
      scenario: scenarioOf(row.reasonCode, row.expectedType),
      status: row.disputeStatus,
      pending,
      expected_type: row.expectedType,
      actual_type: actualType,
      expected_disposition: row.expectedDisposition,
      actual_disposition: actualDisposition,
      type_match: typeMatch,
      disposition_match: dispositionMatch,
      match: typeMatch && dispositionMatch,
      evidence_valid: finished ? row.evidenceValid : null,
      duration_ms:
        finished && row.finishedAt !== null && row.startedAt !== null
          ? row.finishedAt - row.startedAt
          : null,
      profile: row.profile,
      model: row.model,
    };
  });

  const evaluated = rows.filter((row) => !row.pending);
  const finished = rows.filter(
    (row) => row.actual_type !== null || row.actual_disposition !== null,
  );
  const durations = finished
    .flatMap((row) => (row.duration_ms === null ? [] : [row.duration_ms]))
    .sort((a, b) => a - b);

  const scenarios = [...new Set(evaluated.map((row) => row.scenario))].sort();
  const modelCounts = new Map<string, { profile: string; model: string; count: number }>();
  for (const row of finished) {
    if (!row.profile || !row.model) continue;
    const key = `${row.profile}|${row.model}`;
    const entry = modelCounts.get(key) ?? { profile: row.profile, model: row.model, count: 0 };
    entry.count += 1;
    modelCounts.set(key, entry);
  }

  const summary = {
    total_cases: totalCases,
    submitted: rows.length,
    pending: rows.length - evaluated.length,
    evaluated: evaluated.length,
    classification_accuracy: ratio(evaluated.filter((r) => r.type_match).length, evaluated.length),
    disposition_accuracy: ratio(
      evaluated.filter((r) => r.disposition_match).length,
      evaluated.length,
    ),
    evidence_validity_rate: ratio(
      finished.filter((r) => r.evidence_valid === true).length,
      finished.length,
    ),
    avg_investigation_ms: durations.length
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : 0,
    p95_investigation_ms: percentile(durations, 0.95),
    by_scenario: scenarios.map((scenario) => {
      const group = evaluated.filter((row) => row.scenario === scenario);
      return {
        scenario,
        total: group.length,
        classification_accuracy: ratio(group.filter((r) => r.type_match).length, group.length),
        disposition_accuracy: ratio(group.filter((r) => r.disposition_match).length, group.length),
      };
    }),
    models: [...modelCounts.values()].sort((a, b) => b.count - a.count),
  };

  return {
    rows: rows.map((row) => ({
      demo_case_id: row.demo_case_id,
      dispute_id: row.dispute_id,
      scenario: row.scenario,
      status: row.status,
      pending: row.pending,
      expected_type: row.expected_type,
      actual_type: row.actual_type,
      expected_disposition: row.expected_disposition,
      actual_disposition: row.actual_disposition,
      type_match: row.type_match,
      disposition_match: row.disposition_match,
      match: row.match,
      evidence_valid: row.evidence_valid,
      duration_ms: row.duration_ms,
    })),
    accuracy: ratio(evaluated.filter((r) => r.match).length, evaluated.length),
    summary,
  };
}
