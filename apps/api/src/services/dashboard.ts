import { POLICY_REASON_CODES, type PolicyReasonCode } from '@trails/shared';
import { verifyInvestigationChain } from '../ledger/investigation';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import {
  latestInvestigationsFor,
  listAnalystActionsSince,
  listCasesSince,
  listReviewQueue,
  recentFinishedInvestigationIds,
  reviewTotals,
} from '../db/repos/insights';
import { countSla } from '../db/repos/metrics';
import {
  MS_PER_DAY,
  OVERVIEW_DAYS,
  buildArrivals,
  buildKpis,
  buildOverviewTrends,
  buildTypePerformance,
  dayWindows,
  recommendationOf,
  type ActionRow,
  type CaseRow,
} from './insights';

const QUEUE_LIMIT = 8;
const OVERRIDE_LIMIT = 10;
const INTEGRITY_LIMIT = 100;

const REASON_CODES: ReadonlySet<string> = new Set(POLICY_REASON_CODES);

function parseReasons(json: string | null): PolicyReasonCode[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PolicyReasonCode => typeof item === 'string' && REASON_CODES.has(item),
    );
  } catch {
    return [];
  }
}

export async function computeOverview(db: Db, scope: Scope, now: number) {
  const since = dayWindows(now, OVERVIEW_DAYS)[0]?.start ?? now - OVERVIEW_DAYS * MS_PER_DAY;
  const [cases, queueRows, totals, sla] = await Promise.all([
    listCasesSince(db, scope, since),
    listReviewQueue(db, scope, QUEUE_LIMIT),
    reviewTotals(db, scope),
    countSla(db, scope, now),
  ]);
  const latest = await latestInvestigationsFor(
    db,
    scope,
    queueRows.map((row) => row.id),
  );
  const byDispute = new Map(latest.map((row) => [row.disputeId, row]));
  const trends = buildOverviewTrends(cases as CaseRow[], now);

  return {
    now,
    queue: queueRows.map((row) => {
      const investigation = byDispute.get(row.id);
      return {
        id: row.id,
        customer_name: row.customerName,
        classified_type: row.classifiedType,
        amount_minor: row.amountMinor,
        sla_due_at: row.slaDueAt,
        recommendation: recommendationOf(
          investigation?.outcome ?? null,
          investigation?.recommendedAction ?? null,
        ),
        confidence: investigation?.confidence ?? 0,
        reasons: parseReasons(investigation?.policyReasonsJson ?? null),
      };
    }),
    awaiting_count: totals.count,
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

export async function computeInsights(db: Db, scope: Scope, now: number, days: number) {
  const windows = dayWindows(now, days);
  const since = windows[0]?.start ?? now - days * MS_PER_DAY;
  const previousSince = since - days * MS_PER_DAY;
  const [cases, actionRows] = await Promise.all([
    listCasesSince(db, scope, previousSince),
    listAnalystActionsSince(db, scope, previousSince),
  ]);
  const actions: ActionRow[] = actionRows.map((row) => ({
    action: row.action,
    classifiedType: row.classifiedType,
    createdAt: row.createdAt,
  }));
  const typedCases = cases as CaseRow[];

  const overrideRows = actionRows
    .filter((row) => row.action === 'override' && row.createdAt >= since)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, OVERRIDE_LIMIT);
  const latest = await latestInvestigationsFor(
    db,
    scope,
    overrideRows.map((row) => row.disputeId),
  );
  const byDispute = new Map(latest.map((row) => [row.disputeId, row]));

  return {
    days,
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
    overrides: overrideRows.map((row) => ({
      dispute_id: row.disputeId,
      classified_type: row.classifiedType,
      agent_recommended: byDispute.get(row.disputeId)?.recommendedAction ?? null,
      analyst_chose: row.overrideAction,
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
