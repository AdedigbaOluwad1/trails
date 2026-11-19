import { beforeEach, describe, expect, it } from 'vitest';
import { agentSteps, actions, ledgerEntries } from '../db/schema';
import { operatorWorkspace, type OperatorApi } from '../test/operatorPack';
import { issuedCardCaseType } from './issuedCard';

const NOW = Date.UTC(2026, 10, 19, 12);
const USER = 'usr_amaka01';
const CARD = 'crd_0001';
const TXN = 'ctx_0001';
const PAN = '4111111111114821';
const DEADLINE = '2027-03-17T00:00:00.000Z';

let workspace: Awaited<ReturnType<typeof operatorWorkspace>>;

beforeEach(async () => {
  workspace = await operatorWorkspace(NOW);
});

const txn = (over: Record<string, unknown> = {}) => ({
  status: 'cleared',
  cleared_at: '2026-11-17T10:00:00.000Z',
  amount_cents: 2_500_000,
  cleared_amount_cents: 2_500_000,
  merchant_id: 'mer_shoplite',
  merchant_name: 'SHOPLITE LAGOS',
  mcc: '5311',
  entry_mode: 'ecommerce',
  three_ds: 'not_used',
  card_last4: '4821',
  duplicate_count: 1,
  merchant_refund_posted: false,
  dispute_deadline: DEADLINE,
  ...over,
});

const api = (over: OperatorApi = {}): OperatorApi => ({
  [`/v1/cards/${CARD}/transactions/${TXN}`]: txn(),
  [`/v1/cards/${CARD}`]: { status: 'active', reported_at: null, last4: '4821' },
  [`/v1/cards/${CARD}/activity`]: {
    paid_this_merchant_before: false,
    authenticated_payments_90d: 3,
    devices_90d: 1,
  },
  [`/v1/users/${USER}/holds`]: { active_count: 0, latest_reason_class: 'none' },
  ...over,
});

const calls = [
  { name: 'get_card_transaction' },
  { name: 'get_card_status' },
  { name: 'get_screening_status' },
  { name: 'get_card_activity', arguments: { merchant_id: 'mer_shoplite' } },
];

interface Cause {
  name: string;
  claim: string;
  api: OperatorApi;
  outcome: string;
  cite: [string, string][];
  disposition: 'auto_resolve' | 'needs_review';
  action?: string;
  sensitive?: boolean;
  reasons?: string[];
}

const causes: Cause[] = [
  {
    name: 'charged twice by the same merchant',
    claim: 'charged_twice',
    api: api({ [`/v1/cards/${CARD}/transactions/${TXN}`]: txn({ duplicate_count: 2 }) }),
    outcome: 'refund_duplicate',
    cite: [
      ['get_card_transaction', 'data.duplicate_count'],
      ['get_card_status', 'data.status'],
    ],
    disposition: 'auto_resolve',
    action: 'refund_duplicate',
  },
  {
    name: 'a duplicate the processor does not show is held for a person',
    claim: 'charged_twice',
    api: api(),
    outcome: 'refund_duplicate',
    cite: [
      ['get_card_transaction', 'data.duplicate_count'],
      ['get_card_status', 'data.status'],
    ],
    disposition: 'needs_review',
    action: 'refund_duplicate',
  },
  {
    name: 'the merchant already refunded it',
    claim: 'cancelled_or_returned',
    api: api({ [`/v1/cards/${CARD}/transactions/${TXN}`]: txn({ merchant_refund_posted: true }) }),
    outcome: 'merchant_already_refunded',
    cite: [
      ['get_card_transaction', 'data.merchant_refund_posted'],
      ['get_card_status', 'data.status'],
    ],
    disposition: 'auto_resolve',
  },
  {
    name: 'charged after the card was reported stolen',
    claim: 'not_recognised',
    api: api({
      [`/v1/cards/${CARD}`]: {
        status: 'reported_stolen',
        reported_at: '2026-11-16T08:00:00.000Z',
        last4: '4821',
      },
    }),
    outcome: 'file_chargeback',
    cite: [
      ['get_card_status', 'data.status'],
      ['get_card_transaction', 'data.three_ds'],
    ],
    disposition: 'needs_review',
    action: 'prepare_chargeback',
  },
  {
    name: 'not recognised, but authenticated at a merchant the cardholder paid before',
    claim: 'not_recognised',
    api: api({
      [`/v1/cards/${CARD}/transactions/${TXN}`]: txn({ three_ds: 'authenticated' }),
      [`/v1/cards/${CARD}/activity`]: {
        paid_this_merchant_before: true,
        authenticated_payments_90d: 12,
        devices_90d: 1,
      },
    }),
    outcome: 'decline_claim',
    cite: [
      ['get_card_transaction', 'data.three_ds'],
      ['get_card_activity', 'data.paid_this_merchant_before'],
    ],
    disposition: 'needs_review',
    reasons: ['adverse_requires_human'],
  },
  {
    name: 'held by screening',
    claim: 'not_received',
    api: api({
      [`/v1/users/${USER}/holds`]: {
        active_count: 1,
        latest_reason_class: 'compliance',
        latest_customer_message: 'This card is being reviewed.',
      },
    }),
    outcome: 'screening_hold',
    cite: [
      ['get_screening_status', 'data.active_count'],
      ['get_card_status', 'data.status'],
    ],
    disposition: 'needs_review',
    sensitive: true,
    reasons: ['compliance_review'],
  },
];

const intakeFor = (claim: string) => ({
  user_id: USER,
  card_id: CARD,
  transaction_id: TXN,
  claim_type: claim,
  amount_minor: 2_500_000,
});

describe('issued card pack', () => {
  it.each(causes.map((c) => [c.name, c] as const))('%s', async (_name, cause) => {
    const { view } = await workspace.run({
      pack: 'issued-card-dispute',
      intake: intakeFor(cause.claim),
      calls,
      ...cause,
    });
    expect(view.investigation?.evidence_valid).toBe(true);
    expect(view.investigation?.decision?.outcome).toBe(cause.outcome);
    expect(view.investigation?.disposition).toBe(cause.disposition);
    for (const reason of cause.reasons ?? []) {
      expect(view.investigation?.disposition_reasons).toContain(reason);
    }
    expect(view.sensitive).toBe(cause.sensitive ?? false);
    expect(view.actions.map((a) => a.action_key)).toEqual(cause.action ? [cause.action] : []);
  });

  it('covers every outcome', () => {
    const covered = new Set(causes.map((c) => c.outcome));
    for (const outcome of issuedCardCaseType.outcomes) {
      if (outcome.key !== 'manual_review') expect(covered, outcome.key).toContain(outcome.key);
    }
  });

  it('puts the scheme deadline and the evidence into the chargeback pack', async () => {
    const { view } = await workspace.run({
      pack: 'issued-card-dispute',
      intake: intakeFor('not_recognised'),
      calls,
      ...causes[3]!,
    });
    expect(view.actions[0]).toMatchObject({
      action_key: 'prepare_chargeback',
      requires_approval: true,
      state: 'awaiting_approval',
    });
    expect(view.actions[0]!.payload).toMatchObject({
      transaction_id: TXN,
      claim_type: 'not_recognised',
      merchant_id: 'mer_shoplite',
      three_ds: 'not_used',
      card_status: 'reported_stolen',
      card_last4: '****4821',
      dispute_deadline: DEADLINE,
    });
  });

  it('never stores a full card number, even when the processor sends one', async () => {
    await workspace.run({
      pack: 'issued-card-dispute',
      intake: intakeFor('not_recognised'),
      calls,
      ...causes[3]!,
      api: api({
        [`/v1/cards/${CARD}/transactions/${TXN}`]: { ...txn({ card_last4: PAN }), pan: PAN },
        [`/v1/cards/${CARD}`]: { status: 'reported_stolen', reported_at: null, last4: PAN },
      }),
    });
    const stored = JSON.stringify([
      await workspace.db.select().from(agentSteps),
      await workspace.db.select().from(ledgerEntries),
      await workspace.db.select().from(actions),
    ]);
    expect(stored).toContain('reported_stolen');
    expect(stored).not.toContain(PAN);
    expect(stored).not.toContain(PAN.slice(0, 12));
    expect(stored).toContain('****4821');
  });
});
