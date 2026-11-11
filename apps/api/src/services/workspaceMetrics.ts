import { MS_PER_HOUR, SLA_AT_RISK_HOURS } from '@trails/shared';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { listAllToolHealth } from '../db/repos/toolHealth';
import {
  countCaseDeadlinesAtRisk,
  countCasesForMetrics,
  countResolvedByResolver,
  investigationTotals,
} from '../db/repos/workspaceMetrics';

export async function getWorkspaceMetrics(db: Db, scope: Scope, now: number) {
  const [casesOpened, runs, resolved, health, atRisk] = await Promise.all([
    countCasesForMetrics(db, scope),
    investigationTotals(db, scope),
    countResolvedByResolver(db, scope),
    listAllToolHealth(db, scope),
    countCaseDeadlinesAtRisk(db, scope, now, now + SLA_AT_RISK_HOURS * MS_PER_HOUR),
  ]);
  const resolvedTotal = resolved.reduce((sum, row) => sum + row.total, 0);
  const byAgent = resolved.find((row) => row.resolver === 'agent')?.total ?? 0;
  const toolHealth = { unknown: 0, green: 0, amber: 0, red: 0 };
  for (const row of health) toolHealth[row.state] += 1;
  return {
    cases_opened: casesOpened,
    investigations: runs.total,
    tokens: runs.tokens,
    auto_resolve_rate: resolvedTotal === 0 ? null : byAgent / resolvedTotal,
    tool_health: toolHealth,
    deadlines_at_risk: atRisk,
  };
}
