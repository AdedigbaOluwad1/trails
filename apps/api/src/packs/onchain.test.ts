import { beforeEach, describe, expect, it } from 'vitest';
import { operatorWorkspace } from '../test/operatorPack';

const NOW = Date.UTC(2026, 10, 19, 12);
const USER = 'usr_amaka01';
const HASH = '7d4e1b8c2a5f9e0d3b6a8c1f4e7d2b5a9c0e3f6d1b4a7c8e2f5d9b0a3c6e1f4d';
const CURRENT = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
const RETIRED = 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8';
const FOREIGN = 'TXLAQ63Xg1NAzckPwKHvzw7CSEmLMEqcdj';

let workspace: Awaited<ReturnType<typeof operatorWorkspace>>;

beforeEach(async () => {
  workspace = await operatorWorkspace(NOW);
});

type Api = Record<string, Record<string, unknown> | null>;

const chain = (over: Record<string, unknown> = {}) => ({
  status: 'success',
  confirmations: 40,
  confirmations_required: 20,
  finalized: true,
  from_address: 'TSenderAddressXXXXXXXXXXXXXXXXXXXX',
  to_address: CURRENT,
  token: 'USDT',
  token_contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
  amount_cents: 20_000,
  age_minutes: 55,
  ...over,
});

const noHolds = { active_count: 0, latest_reason_class: 'none' };
const complianceHold = {
  active_count: 1,
  latest_reason_class: 'compliance',
  latest_subject_id: HASH,
  latest_customer_message: 'This payment is being reviewed by our compliance team.',
};
const addresses = {
  tron_usdt: CURRENT,
  ethereum_usdt: '0x1111111111111111111111111111111111111111',
  solana_usdc: 'So1anaAddressXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
  retired_tron_usdt: RETIRED,
  retired_ethereum_usdt: null,
  retired_solana_usdc: null,
  supported_pairs: 'tron/USDT, ethereum/USDT, solana/USDC',
};
const ledger = (over: Record<string, unknown> = {}) => ({
  summary: { has_credit: false, has_debit: false, has_reversal: false },
  entries: [],
  ...over,
});

interface Cause {
  name: string;
  pack: 'onchain-deposit' | 'onchain-withdrawal';
  api: Api;
  calls: { name: string; arguments?: Record<string, unknown> }[];
  outcome: string;
  cite: [tool: string, path: string][];
  disposition: 'auto_resolve' | 'needs_review';
  reasons?: string[];
  sensitive?: boolean;
  action?: string;
}

const depositCalls = [
  { name: 'get_chain_tx' },
  { name: 'get_deposit_by_hash' },
  { name: 'get_deposit_addresses' },
  { name: 'get_screening_status' },
  { name: 'get_wallet_ledger', arguments: { window_hours: '72' } },
];

const depositApi = (over: Api = {}): Api => ({
  [`/chain/tron/tx/${HASH}`]: chain(),
  [`/v1/deposits/by-hash/${HASH}`]: { found: false, status: 'not_booked' },
  [`/v1/users/${USER}/deposit-addresses`]: addresses,
  [`/v1/users/${USER}/holds`]: noHolds,
  [`/v1/users/${USER}/wallet/ledger`]: ledger(),
  ...over,
});

const WITHDRAWAL = 'wdr_0001';
const withdrawal = (over: Record<string, unknown> = {}) => ({
  status: 'confirmed',
  network: 'tron',
  token: 'USDT',
  to_address: FOREIGN,
  amount_cents: 20_000,
  fee_cents: 100,
  tx_hash: HASH,
  failure_reason: null,
  refunded: false,
  age_minutes: 90,
  ...over,
});

const withdrawalCalls = [
  { name: 'get_withdrawal' },
  { name: 'get_chain_tx', arguments: { network: 'tron', tx_hash: HASH } },
  { name: 'get_screening_status' },
  { name: 'get_wallet_ledger', arguments: { window_hours: '72' } },
];

const withdrawalApi = (over: Api = {}): Api => ({
  [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal(),
  [`/chain/tron/tx/${HASH}`]: chain({ to_address: FOREIGN }),
  [`/v1/users/${USER}/holds`]: noHolds,
  [`/v1/users/${USER}/wallet/ledger`]: ledger(),
  ...over,
});

const causes: Cause[] = [
  {
    name: 'deposit: confirmed on chain, never booked',
    pack: 'onchain-deposit',
    api: depositApi(),
    calls: depositCalls,
    outcome: 'credit_deposit',
    cite: [
      ['get_chain_tx', 'data.finalized'],
      ['get_deposit_by_hash', 'data.found'],
    ],
    disposition: 'auto_resolve',
    action: 'credit_deposit',
  },
  {
    name: 'deposit: under-confirmed',
    pack: 'onchain-deposit',
    api: depositApi({
      [`/chain/tron/tx/${HASH}`]: chain({ confirmations: 3, finalized: false }),
      [`/v1/deposits/by-hash/${HASH}`]: { found: true, status: 'confirming' },
    }),
    calls: depositCalls,
    outcome: 'wait_for_confirmations',
    cite: [
      ['get_chain_tx', 'data.finalized'],
      ['get_deposit_by_hash', 'data.status'],
    ],
    disposition: 'auto_resolve',
  },
  {
    name: 'deposit: credited late',
    pack: 'onchain-deposit',
    api: depositApi({
      [`/v1/deposits/by-hash/${HASH}`]: {
        found: true,
        status: 'credited',
        credited_cents: 19_800,
        fee_cents: 200,
      },
      [`/v1/users/${USER}/wallet/ledger`]: ledger({
        summary: { has_credit: true, has_debit: false, has_reversal: false },
      }),
    }),
    calls: depositCalls,
    outcome: 'already_credited',
    cite: [
      ['get_deposit_by_hash', 'data.status'],
      ['get_wallet_ledger', 'data.summary.has_credit'],
    ],
    disposition: 'auto_resolve',
  },
  {
    name: 'deposit: wrong network or unsupported token',
    pack: 'onchain-deposit',
    api: depositApi({
      [`/v1/deposits/by-hash/${HASH}`]: { found: true, status: 'unsupported_asset' },
    }),
    calls: depositCalls,
    outcome: 'unsupported_asset',
    cite: [
      ['get_deposit_by_hash', 'data.status'],
      ['get_deposit_addresses', 'data.supported_pairs'],
    ],
    disposition: 'needs_review',
    reasons: ['adverse_requires_human'],
  },
  {
    name: 'deposit: sent to a retired address',
    pack: 'onchain-deposit',
    api: depositApi({ [`/chain/tron/tx/${HASH}`]: chain({ to_address: RETIRED }) }),
    calls: depositCalls,
    outcome: 'retired_address',
    cite: [
      ['get_chain_tx', 'data.to_address'],
      ['get_deposit_addresses', 'data.retired_tron_usdt'],
    ],
    disposition: 'needs_review',
  },
  {
    name: 'deposit: sent to someone else',
    pack: 'onchain-deposit',
    api: depositApi({ [`/chain/tron/tx/${HASH}`]: chain({ to_address: FOREIGN }) }),
    calls: depositCalls,
    outcome: 'not_our_address',
    cite: [
      ['get_chain_tx', 'data.to_address'],
      ['get_deposit_addresses', 'data.tron_usdt'],
    ],
    disposition: 'needs_review',
    reasons: ['adverse_requires_human'],
  },
  {
    name: 'deposit: hash not found on chain',
    pack: 'onchain-deposit',
    api: depositApi({ [`/chain/tron/tx/${HASH}`]: null }),
    calls: depositCalls,
    outcome: 'not_found_on_chain',
    cite: [
      ['get_deposit_by_hash', 'data.found'],
      ['get_deposit_addresses', 'data.tron_usdt'],
    ],
    disposition: 'needs_review',
    reasons: ['adverse_requires_human'],
  },
  {
    name: 'deposit: held by screening',
    pack: 'onchain-deposit',
    api: depositApi({
      [`/v1/deposits/by-hash/${HASH}`]: { found: true, status: 'held' },
      [`/v1/users/${USER}/holds`]: complianceHold,
    }),
    calls: depositCalls,
    outcome: 'screening_hold',
    cite: [
      ['get_deposit_by_hash', 'data.status'],
      ['get_screening_status', 'data.active_count'],
    ],
    disposition: 'needs_review',
    reasons: ['compliance_review'],
    sensitive: true,
  },
  {
    name: 'deposit: a credit on an unfinalized transfer is held for a person',
    pack: 'onchain-deposit',
    api: depositApi({ [`/chain/tron/tx/${HASH}`]: chain({ confirmations: 3, finalized: false }) }),
    calls: depositCalls,
    outcome: 'credit_deposit',
    cite: [
      ['get_chain_tx', 'data.status'],
      ['get_deposit_by_hash', 'data.found'],
    ],
    disposition: 'needs_review',
    action: 'credit_deposit',
  },
  {
    name: 'withdrawal: delivered to the destination the customer entered',
    pack: 'onchain-withdrawal',
    api: withdrawalApi(),
    calls: withdrawalCalls,
    outcome: 'delivered_on_chain',
    cite: [
      ['get_withdrawal', 'data.to_address'],
      ['get_chain_tx', 'data.to_address'],
    ],
    disposition: 'needs_review',
    reasons: ['adverse_requires_human'],
  },
  {
    name: 'withdrawal: broadcast and still confirming',
    pack: 'onchain-withdrawal',
    api: withdrawalApi({
      [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal({ status: 'broadcast' }),
      [`/chain/tron/tx/${HASH}`]: chain({
        to_address: FOREIGN,
        finalized: false,
        confirmations: 4,
      }),
    }),
    calls: withdrawalCalls,
    outcome: 'wait_for_confirmations',
    cite: [
      ['get_withdrawal', 'data.status'],
      ['get_chain_tx', 'data.finalized'],
    ],
    disposition: 'auto_resolve',
  },
  {
    name: 'withdrawal: failed and not refunded',
    pack: 'onchain-withdrawal',
    api: withdrawalApi({
      [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal({
        status: 'failed',
        failure_reason: 'Out of energy',
      }),
      [`/chain/tron/tx/${HASH}`]: chain({ status: 'failed', to_address: FOREIGN }),
    }),
    calls: withdrawalCalls,
    outcome: 'refund_failed_withdrawal',
    cite: [
      ['get_withdrawal', 'data.status'],
      ['get_wallet_ledger', 'data.summary.has_reversal'],
    ],
    disposition: 'auto_resolve',
    action: 'refund_withdrawal',
  },
  {
    name: 'withdrawal: broadcast but dropped from the chain',
    pack: 'onchain-withdrawal',
    api: withdrawalApi({
      [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal({ status: 'broadcast', age_minutes: 600 }),
      [`/chain/tron/tx/${HASH}`]: null,
    }),
    calls: withdrawalCalls,
    outcome: 'refund_failed_withdrawal',
    cite: [
      ['get_withdrawal', 'data.status'],
      ['get_wallet_ledger', 'data.summary.has_reversal'],
    ],
    disposition: 'auto_resolve',
    action: 'refund_withdrawal',
  },
  {
    name: 'withdrawal: already refunded',
    pack: 'onchain-withdrawal',
    api: withdrawalApi({
      [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal({ status: 'refunded', refunded: true }),
      [`/v1/users/${USER}/wallet/ledger`]: ledger({
        summary: { has_credit: false, has_debit: true, has_reversal: true },
      }),
    }),
    calls: withdrawalCalls,
    outcome: 'already_refunded',
    cite: [
      ['get_withdrawal', 'data.refunded'],
      ['get_wallet_ledger', 'data.summary.has_reversal'],
    ],
    disposition: 'auto_resolve',
  },
  {
    name: 'withdrawal: a second refund is held for a person',
    pack: 'onchain-withdrawal',
    api: withdrawalApi({
      [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal({ status: 'failed', refunded: true }),
    }),
    calls: withdrawalCalls,
    outcome: 'refund_failed_withdrawal',
    cite: [
      ['get_withdrawal', 'data.status'],
      ['get_withdrawal', 'data.refunded'],
    ],
    disposition: 'needs_review',
    action: 'refund_withdrawal',
  },
  {
    name: 'withdrawal: stuck before broadcast',
    pack: 'onchain-withdrawal',
    api: withdrawalApi({
      [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal({
        status: 'requested',
        tx_hash: null,
        age_minutes: 240,
      }),
    }),
    calls: withdrawalCalls.filter((c) => c.name !== 'get_chain_tx'),
    outcome: 'stuck_in_queue',
    cite: [
      ['get_withdrawal', 'data.status'],
      ['get_withdrawal', 'data.age_minutes'],
    ],
    disposition: 'needs_review',
  },
  {
    name: 'withdrawal: held by screening',
    pack: 'onchain-withdrawal',
    api: withdrawalApi({
      [`/v1/withdrawals/${WITHDRAWAL}`]: withdrawal({ status: 'requested', tx_hash: null }),
      [`/v1/users/${USER}/holds`]: complianceHold,
    }),
    calls: withdrawalCalls.filter((c) => c.name !== 'get_chain_tx'),
    outcome: 'screening_hold',
    cite: [
      ['get_withdrawal', 'data.status'],
      ['get_screening_status', 'data.active_count'],
    ],
    disposition: 'needs_review',
    reasons: ['compliance_review'],
    sensitive: true,
  },
];

async function investigate(cause: Cause) {
  const intake =
    cause.pack === 'onchain-deposit'
      ? { user_id: USER, tx_hash: HASH, network: 'tron', token: 'USDT', amount_minor: 20_000 }
      : {
          user_id: USER,
          withdrawal_id: WITHDRAWAL,
          network: 'tron',
          token: 'USDT',
          amount_minor: 20_000,
        };
  return workspace.run({ ...cause, intake });
}

describe('on-chain packs', () => {
  it.each(causes.map((c) => [c.name, c] as const))('%s', async (_name, cause) => {
    const { view } = await investigate(cause);
    expect(view.investigation?.evidence_valid).toBe(true);
    expect(view.investigation?.decision?.outcome).toBe(cause.outcome);
    expect(view.investigation?.disposition).toBe(cause.disposition);
    for (const reason of cause.reasons ?? []) {
      expect(view.investigation?.disposition_reasons).toContain(reason);
    }
    expect(view.sensitive).toBe(cause.sensitive ?? false);
    expect(view.actions.map((a) => a.action_key)).toEqual(cause.action ? [cause.action] : []);
  });

  it('draws the money timeline from tagged facts and marks where it stopped', async () => {
    const byName = (name: string) => causes.find((c) => c.name === name)!;
    const timelineOf = async (name: string) => (await investigate(byName(name))).trace.timeline;
    const credited = await timelineOf('deposit: credited late');
    expect(credited.hops.map((h) => [h.label, h.reached])).toEqual([
      ['Sent on chain', true],
      ['Confirmed on chain', true],
      ['Seen by the operator', true],
      ['Credited to the wallet', true],
    ]);
    expect(credited.stopped_at).toBeNull();

    const neverBooked = await timelineOf('deposit: confirmed on chain, never booked');
    expect(neverBooked.stopped_at).toBe(3);
    expect(neverBooked.hops.find((h) => h.order === 3)).toMatchObject({
      label: 'Seen by the operator',
      reached: false,
      tool: 'get_deposit_by_hash',
    });

    const missing = await timelineOf('deposit: hash not found on chain');
    expect(missing.stopped_at).toBe(1);
    expect(missing.hops[0]).toMatchObject({ reached: false, step_ref: null });
  });

  it('covers every outcome of both case types', async () => {
    const { onchainDepositCaseType, onchainWithdrawalCaseType } = await import('./onchain');
    for (const caseType of [onchainDepositCaseType, onchainWithdrawalCaseType]) {
      const covered = new Set(causes.map((c) => c.outcome));
      for (const outcome of caseType.outcomes) {
        if (outcome.key === 'manual_review') continue;
        expect(covered, outcome.key).toContain(outcome.key);
      }
    }
  });
});
