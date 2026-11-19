import { beforeEach, describe, expect, it } from 'vitest';
import { operatorWorkspace, type OperatorApi } from '../test/operatorPack';
import { ledgerTransferCaseType } from './ledgerTransfer';

const NOW = Date.UTC(2026, 10, 19, 12);
const USER = 'usr_amaka01';
const TRANSFER = 'trf_0001';
const MEANT = 'tunde.o';

let workspace: Awaited<ReturnType<typeof operatorWorkspace>>;

beforeEach(async () => {
  workspace = await operatorWorkspace(NOW);
});

const transfer = (over: Record<string, unknown> = {}) => ({
  status: 'completed',
  age_minutes: 45,
  to_handle: MEANT,
  to_name: 'Tunde O.',
  amount_cents: 1_500_000,
  debit_count: 1,
  recipient_credited: true,
  reversed: false,
  ...over,
});

const api = (over: OperatorApi = {}): OperatorApi => ({
  [`/v1/transfers/${TRANSFER}`]: transfer(),
  [`/v1/recipients/${MEANT}`]: { found: true, name: 'Tunde O.' },
  [`/v1/users/${USER}/wallet/ledger`]: {
    summary: { has_credit: false, has_debit: true, has_reversal: false },
  },
  [`/v1/users/${USER}/holds`]: { active_count: 0, latest_reason_class: 'none' },
  ...over,
});

const calls = [
  { name: 'get_transfer' },
  { name: 'get_screening_status' },
  { name: 'get_recipient' },
  { name: 'get_wallet_ledger', arguments: { window_hours: '72' } },
];

interface Cause {
  name: string;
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
    name: 'charged twice for one transfer',
    api: api({ [`/v1/transfers/${TRANSFER}`]: transfer({ debit_count: 2 }) }),
    outcome: 'refund_duplicate',
    cite: [
      ['get_transfer', 'data.debit_count'],
      ['get_wallet_ledger', 'data.summary.has_debit'],
    ],
    disposition: 'auto_resolve',
    action: 'refund_duplicate',
  },
  {
    name: 'a duplicate the ledger does not show is held for a person',
    api: api(),
    outcome: 'refund_duplicate',
    cite: [
      ['get_transfer', 'data.debit_count'],
      ['get_wallet_ledger', 'data.summary.has_debit'],
    ],
    disposition: 'needs_review',
    action: 'refund_duplicate',
  },
  {
    name: 'completed but the recipient was not credited',
    api: api({ [`/v1/transfers/${TRANSFER}`]: transfer({ recipient_credited: false }) }),
    outcome: 'credit_recipient',
    cite: [
      ['get_transfer', 'data.status'],
      ['get_transfer', 'data.recipient_credited'],
    ],
    disposition: 'auto_resolve',
    action: 'credit_recipient',
  },
  {
    name: 'failed and the money never came back',
    api: api({
      [`/v1/transfers/${TRANSFER}`]: transfer({ status: 'failed', recipient_credited: false }),
    }),
    outcome: 'reverse_failed_transfer',
    cite: [
      ['get_transfer', 'data.reversed'],
      ['get_wallet_ledger', 'data.summary.has_reversal'],
    ],
    disposition: 'auto_resolve',
    action: 'reverse_failed_transfer',
  },
  {
    name: 'failed and already returned',
    api: api({
      [`/v1/transfers/${TRANSFER}`]: transfer({
        status: 'failed',
        recipient_credited: false,
        reversed: true,
      }),
    }),
    outcome: 'already_reversed',
    cite: [
      ['get_transfer', 'data.status'],
      ['get_transfer', 'data.reversed'],
    ],
    disposition: 'auto_resolve',
  },
  {
    name: 'a second return is held for a person',
    api: api({
      [`/v1/transfers/${TRANSFER}`]: transfer({ status: 'failed', reversed: true }),
    }),
    outcome: 'reverse_failed_transfer',
    cite: [
      ['get_transfer', 'data.status'],
      ['get_transfer', 'data.reversed'],
    ],
    disposition: 'needs_review',
    action: 'reverse_failed_transfer',
  },
  {
    name: 'pending for a few minutes',
    api: api({
      [`/v1/transfers/${TRANSFER}`]: transfer({
        status: 'pending',
        age_minutes: 5,
        recipient_credited: false,
      }),
    }),
    outcome: 'wait_pending',
    cite: [
      ['get_transfer', 'data.status'],
      ['get_transfer', 'data.age_minutes'],
    ],
    disposition: 'auto_resolve',
  },
  {
    name: 'pending for hours',
    api: api({
      [`/v1/transfers/${TRANSFER}`]: transfer({
        status: 'pending',
        age_minutes: 300,
        recipient_credited: false,
      }),
    }),
    outcome: 'stuck_pending',
    cite: [
      ['get_transfer', 'data.status'],
      ['get_transfer', 'data.age_minutes'],
    ],
    disposition: 'needs_review',
  },
  {
    name: 'sent to the wrong person',
    api: api({
      [`/v1/transfers/${TRANSFER}`]: transfer({ to_handle: 'tunde.0', to_name: 'Tunde Oke' }),
    }),
    outcome: 'wrong_recipient',
    cite: [
      ['get_transfer', 'data.to_handle'],
      ['get_recipient', 'data.name'],
    ],
    disposition: 'needs_review',
    reasons: ['adverse_requires_human'],
  },
  {
    name: 'held by screening',
    api: api({
      [`/v1/users/${USER}/holds`]: {
        active_count: 1,
        latest_reason_class: 'compliance',
        latest_customer_message: 'This transfer is being reviewed.',
      },
    }),
    outcome: 'screening_hold',
    cite: [
      ['get_screening_status', 'data.active_count'],
      ['get_transfer', 'data.status'],
    ],
    disposition: 'needs_review',
    sensitive: true,
    reasons: ['compliance_review'],
  },
];

const intake = {
  user_id: USER,
  transfer_id: TRANSFER,
  intended_handle: MEANT,
  amount_minor: 1_500_000,
};

describe('ledger transfer pack', () => {
  it.each(causes.map((c) => [c.name, c] as const))('%s', async (_name, cause) => {
    const { view } = await workspace.run({ pack: 'ledger-transfer', intake, calls, ...cause });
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
    for (const outcome of ledgerTransferCaseType.outcomes) {
      if (outcome.key !== 'manual_review') expect(covered, outcome.key).toContain(outcome.key);
    }
  });

  it('shows where the money is on one ledger', async () => {
    const { trace } = await workspace.run({
      pack: 'ledger-transfer',
      intake,
      calls,
      ...causes[2]!,
    });
    expect(trace.timeline.hops.map((h) => [h.label, h.reached])).toEqual([
      ['Sent by the customer', true],
      ['Debited from the sender', true],
      ['Credited to the recipient', false],
    ]);
    expect(trace.timeline.stopped_at).toBe(3);
  });
});
