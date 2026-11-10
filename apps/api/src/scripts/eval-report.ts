export interface EvalReportData {
  rows: {
    dispute_id: string;
    scenario: string;
    status: string;
    pending: boolean;
    expected_type: string;
    actual_type: string | null;
    expected_disposition: string;
    actual_disposition: string | null;
    match: boolean;
  }[];
  accuracy: number;
  summary: {
    total_cases: number;
    submitted: number;
    pending: number;
    evaluated: number;
    classification_accuracy: number;
    disposition_accuracy: number;
    evidence_validity_rate: number;
    avg_investigation_ms: number;
    p95_investigation_ms: number;
    by_scenario: {
      scenario: string;
      total: number;
      classification_accuracy: number;
      disposition_accuracy: number;
    }[];
    models: { profile: string; model: string; count: number }[];
  };
}

export const TARGETS = { classification: 0.9, disposition: 0.9, evidence: 1 } as const;

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const pad = (text: string, width: number) => text.padEnd(width);
const padStart = (text: string, width: number) => text.padStart(width);

export function evalPassed(report: EvalReportData): boolean {
  const s = report.summary;
  return (
    s.evaluated > 0 &&
    s.pending === 0 &&
    s.classification_accuracy >= TARGETS.classification &&
    s.disposition_accuracy >= TARGETS.disposition &&
    s.evidence_validity_rate >= TARGETS.evidence
  );
}

export function formatReport(report: EvalReportData): string {
  const s = report.summary;
  const verdict = (value: number, target: number) => (value >= target ? 'PASS' : 'BELOW TARGET');
  const lines: string[] = [];

  lines.push(
    `Eval: ${s.evaluated} of ${s.total_cases} demo cases evaluated` +
      (s.pending > 0 ? `, ${s.pending} still running` : ''),
  );
  lines.push(
    s.models.length
      ? `Model: ${s.models.map((m) => `${m.model} (profile ${m.profile}, ${m.count} cases)`).join('; ')}`
      : 'Model: none finished yet',
  );
  lines.push('');
  lines.push(
    `Classification accuracy  ${padStart(percent(s.classification_accuracy), 7)}   target ${percent(TARGETS.classification)}   ${verdict(s.classification_accuracy, TARGETS.classification)}`,
  );
  lines.push(
    `Disposition accuracy     ${padStart(percent(s.disposition_accuracy), 7)}   target ${percent(TARGETS.disposition)}   ${verdict(s.disposition_accuracy, TARGETS.disposition)}`,
  );
  lines.push(
    `Evidence validity        ${padStart(percent(s.evidence_validity_rate), 7)}   target ${percent(TARGETS.evidence)}  ${verdict(s.evidence_validity_rate, TARGETS.evidence)}`,
  );
  lines.push(
    `Investigation time       avg ${seconds(s.avg_investigation_ms)}   p95 ${seconds(s.p95_investigation_ms)}`,
  );
  lines.push('');
  lines.push(
    `${pad('Scenario', 20)}${padStart('Cases', 6)}${padStart('Classification', 17)}${padStart('Disposition', 14)}`,
  );
  for (const row of s.by_scenario) {
    lines.push(
      `${pad(row.scenario, 20)}${padStart(String(row.total), 6)}${padStart(percent(row.classification_accuracy), 17)}${padStart(percent(row.disposition_accuracy), 14)}`,
    );
  }

  const misses = report.rows.filter((row) => !row.pending && !row.match);
  if (misses.length > 0) {
    lines.push('');
    lines.push('Mismatches:');
    for (const row of misses) {
      lines.push(
        `  ${row.dispute_id}  ${row.scenario}: expected ${row.expected_type} / ${row.expected_disposition}, got ${row.actual_type ?? 'no result'} / ${row.actual_disposition ?? 'no result'} (${row.status})`,
      );
    }
  }
  return lines.join('\n');
}
