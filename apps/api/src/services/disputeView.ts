import { verifyChain } from '../agent/audit';
import { profileKind } from '../ai/profiles';
import { listActionsForDispute } from '../db/repos/actions';
import type { Db } from '../db/client';
import { getDisputeById } from '../db/repos/disputes';
import { getLatestInvestigation } from '../db/repos/investigations';
import { listSteps } from '../db/repos/steps';
import { getCustomerById, getMerchantById, getTransactionById } from '../db/repos/transactions';
import {
  toAnalystAction,
  toCustomerSummary,
  toDisputeSummary,
  toInvestigationSummary,
  toTraceStep,
  toTransactionSummary,
} from '../presenters/disputes';

export async function loadDisputeDetail(db: Db, id: string, aiProfilesJson?: string) {
  const dispute = await getDisputeById(db, id);
  if (!dispute) return null;

  const [transaction, customer, investigation, actions] = await Promise.all([
    getTransactionById(db, dispute.transactionId),
    getCustomerById(db, dispute.customerId),
    getLatestInvestigation(db, dispute.id),
    listActionsForDispute(db, dispute.id),
  ]);
  if (!transaction || !customer) return null;

  const merchant = transaction.merchantId
    ? await getMerchantById(db, transaction.merchantId)
    : undefined;

  const body = {
    dispute: toDisputeSummary(dispute, transaction, customer, investigation),
    transaction: toTransactionSummary(transaction, merchant?.name ?? null),
    customer: toCustomerSummary(customer),
    investigation: investigation
      ? toInvestigationSummary(
          investigation,
          dispute.classifiedType,
          profileKind(aiProfilesJson, investigation.profile),
        )
      : null,
    analyst_actions: actions.map(toAnalystAction),
  };
  return { body, investigationId: investigation?.id ?? null };
}

export async function loadTrace(db: Db, id: string, afterSeq: number, aiProfilesJson?: string) {
  const dispute = await getDisputeById(db, id);
  if (!dispute) return null;

  const investigation = await getLatestInvestigation(db, id);
  if (!investigation) return { investigation: null, steps: [], done: false };

  const steps = await listSteps(db, investigation.id, afterSeq);
  return {
    investigation: toInvestigationSummary(
      investigation,
      dispute.classifiedType,
      profileKind(aiProfilesJson, investigation.profile),
    ),
    steps: steps.map(toTraceStep),
    done: investigation.status !== 'running',
  };
}

export async function buildCaseFile(db: Db, id: string, now: number, aiProfilesJson?: string) {
  const detail = await loadDisputeDetail(db, id, aiProfilesJson);
  if (!detail) return null;
  const steps = detail.investigationId ? await listSteps(db, detail.investigationId) : [];
  return {
    ...detail.body,
    steps: steps.map(toTraceStep),
    chain_verification: detail.investigationId
      ? await verifyChain(db, detail.investigationId)
      : null,
    generated_at: now,
  };
}

export async function loadVerification(db: Db, id: string) {
  const dispute = await getDisputeById(db, id);
  if (!dispute) return null;
  const investigation = await getLatestInvestigation(db, id);
  if (!investigation) return { valid: true, checked: 0 };
  return verifyChain(db, investigation.id);
}
