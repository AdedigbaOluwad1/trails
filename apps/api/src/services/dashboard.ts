import { verifyInvestigationChain } from '../ledger/investigation';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { stateOf } from '../actions/transitions';
import { listEventsForActions, listWorkspaceActions } from '../db/repos/caseActions';
import { getCaseById } from '../db/repos/cases';
import { buildOperations } from './operations';
import { getCaseTypeVersionById } from '../db/repos/caseTypes';
import {
  latestInvestigationsForCases,
  listAnalystActionRows,
  listCasesSince,
  listReviewQueue,
  recentFinishedInvestigationIds,
  reviewTotals,
} from '../db/repos/insights';
import { countSla } from '../db/repos/metrics';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import {
  MS_PER_DAY,
  OVERVIEW_DAYS,
  buildArrivals,
  buildKpis,
  buildOverviewTrends,
  buildTypePerformance,
  dayWindows,
  type ActionRow,
  type CaseRow,
} from './insights';

const QUEUE_LIMIT = 8;
const OVERRIDE_LIMIT = 10;
const INTEGRITY_LIMIT = 100;

async function outcomeLabels(db: Db, scope: Scope, versionIds: readonly string[]) {
  const labels = new Map<string, Map<string, string>>();
  for (const id of new Set(versionIds)) {
    const version = await getCaseTypeVersionById(db, scope, id);
    const parsed = version
      ? caseTypeDefinitionSchema.safeParse(JSON.parse(version.definitionJson))
      : null;
    if (parsed?.success) {
      labels.set(id, new Map(parsed.data.outcomes.map((outcome) => [outcome.key, outcome.label])));
    }
  }
  return labels;
}

export async function computeOverview(
  db: Db,
  scope: Scope,
  now: number,
  sensitiveVisible: boolean,
) {
  const since = dayWindows(now, OVERVIEW_DAYS)[0]?.start ?? now - OVERVIEW_DAYS * MS_PER_DAY;
  const [cases, queueRows, totals, sla] = await Promise.all([
    listCasesSince(db, scope, since),
    listReviewQueue(db, scope, QUEUE_LIMIT),
    reviewTotals(db, scope),
    countSla(db, scope, now),
  ]);
  const [latest, labels] = await Promise.all([
    latestInvestigationsForCases(
      db,
      scope,
      queueRows.map((row) => row.id),
    ),
    outcomeLabels(
      db,
      scope,
      queueRows.map((row) => row.caseTypeVersionId),
    ),
  ]);
  const byCase = new Map(latest.map((row) => [row.caseId, row]));
  const trends = buildOverviewTrends(cases as CaseRow[], now);

  return {
    now,
    queue: queueRows.map((row) => {
      const hidden = row.sensitive && !sensitiveVisible;
      const investigation = hidden ? undefined : byCase.get(row.id);
      const key = investigation?.outcomeKey ?? null;
      return {
        id: row.id,
        reference: row.externalRef ?? row.id,
        case_type: row.caseType,
        amount_minor: row.amountMinor,
        currency: row.currency,
        state: row.state,
        sla_due_at: row.slaDueAt,
        created_at: row.createdAt,
        outcome_key: key,
        outcome_label: key ? (labels.get(row.caseTypeVersionId)?.get(key) ?? key) : null,
        confidence: investigation?.confidence ?? null,
      };
    }),
    awaiting_count: totals.count,
    inquiries: await openInquiries(db, scope, now),
    at_risk_count: sla.atRisk + sla.breached,
    value_in_review_minor: totals.valueMinor,
    auto_resolved_percent: trends.autoResolvedPercent,
    auto_resolved_delta: trends.autoResolvedDelta,
    trends: {
      awaiting: trends.awaiting,
      at_risk: trends.atRisk,
      auto_resolved: trends.autoResolved,
    },
  };
}

export async function computeInsights(
  db: Db,
  scope: Scope,
  now: number,
  days: number,
  sensitiveVisible: boolean,
) {
  const windows = dayWindows(now, days);
  const since = windows[0]?.start ?? now - days * MS_PER_DAY;
  const previousSince = since - days * MS_PER_DAY;
  const [cases, actionRows] = await Promise.all([
    listCasesSince(db, scope, previousSince),
    listAnalystActionRows(db, scope, previousSince),
  ]);
  const actions: ActionRow[] = actionRows.map((row) => ({
    action: row.action,
    caseType: row.caseType,
    createdAt: row.createdAt,
  }));
  const typedCases = cases as CaseRow[];

  const overrideRows = actionRows
    .filter((row) => row.action === 'override' && row.createdAt >= since)
    .slice(0, OVERRIDE_LIMIT);
  const latest = await latestInvestigationsForCases(
    db,
    scope,
    overrideRows.map((row) => row.caseId),
  );
  const byCase = new Map(latest.map((row) => [row.caseId, row]));
  const hiddenCases = new Set<string>();
  if (!sensitiveVisible) {
    for (const row of overrideRows) {
      if ((await getCaseById(db, scope, row.caseId))?.sensitive) hiddenCases.add(row.caseId);
    }
  }

  return {
    days,
    operations: buildOperations(
      typedCases.map((row) => ({
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        slaDueAt: row.slaDueAt,
        resolvedAt: row.resolvedAt,
        resolvedBy: row.resolvedBy,
      })),
      actionRows.map((row) => ({
        caseId: row.caseId,
        action: row.action,
        createdAt: row.createdAt,
      })),
      now,
      since,
    ),
    kpis: buildKpis(typedCases, actions, now, days).map((kpi) => ({
      key: kpi.key,
      unit: kpi.unit,
      value: kpi.value,
      delta: kpi.delta,
      trend: kpi.trend,
    })),
    arrivals: buildArrivals(typedCases, since),
    types: buildTypePerformance(typedCases, actions, since, now).map((row) => ({
      type: row.type,
      cases: row.cases,
      auto_resolved_percent: row.autoResolvedPercent,
      agreement_percent: row.agreementPercent,
      median_minutes: row.medianMinutes,
    })),
    overrides: overrideRows
      .filter((row) => !hiddenCases.has(row.caseId))
      .map((row) => ({
        case_id: row.caseId,
        case_type: row.caseType,
        agent_recommended: byCase.get(row.caseId)?.outcomeKey ?? null,
        analyst_chose: row.outcome,
        reason: row.reason,
        created_at: row.createdAt,
      })),
  };
}

export async function computeIntegrity(db: Db, scope: Scope, now: number) {
  const ids = await recentFinishedInvestigationIds(db, scope, INTEGRITY_LIMIT);
  const results = await Promise.all(
    ids.map(async (id) => ({ id, result: await verifyInvestigationChain(db, scope, id) })),
  );
  const broken = results.find((entry) => !entry.result.valid);
  return {
    verified: broken === undefined,
    investigations_checked: results.length,
    steps_checked: results.reduce((sum, entry) => sum + entry.result.checked, 0),
    checked_at: now,
    broken: broken ? { investigation_id: broken.id, seq: broken.result.broken_at_seq ?? 0 } : null,
  };
}

async function openInquiries(db: Db, scope: Scope, now: number) {
  const all = await listWorkspaceActions(db, scope);
  const inquiries = all.filter((action) => action.paramsJson.includes('"follow_up_by"'));
  if (inquiries.length === 0) return { open: 0, overdue: 0 };
  const events = await listEventsForActions(
    db,
    scope,
    inquiries.map((a) => a.id),
  );
  let open = 0;
  let overdue = 0;
  for (const action of inquiries) {
    if (stateOf(events.filter((e) => e.actionId === action.id)) !== 'sent') continue;
    open += 1;
    const followUpBy = (JSON.parse(action.paramsJson) as { follow_up_by?: unknown }).follow_up_by;
    if (typeof followUpBy === 'number' && followUpBy < now) overdue += 1;
  }
  return { open, overdue };
}
