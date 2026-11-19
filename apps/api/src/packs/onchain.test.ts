import { ROLE_PERMISSIONS } from '@trails/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '../config/service';
import { DEMO_SCOPE } from '../db/scope';
import type { AppEnv } from '../env';
import { handleQueue } from '../queue/consumer';
import { INVESTIGATION_QUEUE } from '../queue/names';
import { seedDatabase } from '../seed';
import { getCaseTrace } from '../services/caseTrace';
import { getCaseView } from '../services/caseView';
import { createCase } from '../services/cases';
import { createConnection } from '../services/connections';
import { importPack } from '../services/packs';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { createScriptedProvider, stepIdsFrom, toolTurn } from '../test/fakeProvider';

const NOW = Date.UTC(2026, 10, 19, 12);
const HOST = 'api.operator.example';
const USER = 'usr_amaka01';
const HASH = '7d4e1b8c2a5f9e0d3b6a8c1f4e7d2b5a9c0e3f6d1b4a7c8e2f5d9b0a3c6e1f4d';
const CURRENT = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
const RETIRED = 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8';
const FOREIGN = 'TXLAQ63Xg1NAzckPwKHvzw7CSEmLMEqcdj';

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let config: ConfigService;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  await seedDatabase(db, { seed: 1, now: NOW });
  config = new ConfigService({
    db,
    scope: DEMO_SCOPE,
    kv: createFakeKv().kv,
    aiActiveProfileFallback: 'onprem',
    now: () => NOW,
  });
  await config.update(
    { 'policy.fx_rates': { USD: 150_000 }, 'policy.value_cap_minor': 100_000_000 },
    'test',
  );
  sqlite
    .prepare(`update workspaces set shadow_mode = 0, auto_execute_enabled = 1 where id = 'ws_demo'`)
    .run();
  await createConnection(
    { db, scope: DEMO_SCOPE, masterKey: undefined },
    { name: 'operator', base_url: `https://${HOST}`, allowed_hosts: [HOST], auth_type: 'none' },
  );
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

type Api = Record<string, Record<string, unknown> | null>;

function operatorApi(api: Api): typeof fetch {
  return async (input, init) => {
    const path = new URL(new Request(input, init).url).pathname;
    const key = Object.keys(api).find((pattern) => new RegExp(`^${pattern}$`).test(path));
    const body = key === undefined ? undefined : api[key];
    if (!body) {
      return new Response(JSON.stringify({ error: { code: 'not_found' } }), { status: 404 });
    }
    return new Response(JSON.stringify({ data: body }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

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
  await importPack(
    { db, scope: DEMO_SCOPE, actor: 'ops@operator.example', now: () => NOW },
    cause.pack,
    { 'operator-api': 'operator' },
  );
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
  const made = await createCase(
    { db, scope: DEMO_SCOPE, now: () => NOW },
    { caseType: cause.pack, intake, idempotencyKey: `onchain-${causes.indexOf(cause)}` },
  );
  const { provider } = createScriptedProvider([
    toolTurn(cause.calls.map((call, i) => ({ id: `c${i}`, ...call }))),
    (request) => {
      const ids = stepIdsFrom(request);
      const idOf = (tool: string) => ids[cause.calls.findIndex((c) => c.name === tool)]!;
      return toolTurn([
        {
          name: 'submit_decision',
          arguments: {
            outcome: cause.outcome,
            confidence: 0.95,
            risk_level: 'low',
            reasoning: `The lookups show ${cause.outcome.replaceAll('_', ' ')}, as cited in the evidence.`,
            evidence: cause.cite.map(([tool, path]) => ({
              tool_call_id: idOf(tool),
              claim: `${tool} shows ${path}.`,
              path,
            })),
            customer_message: 'We have checked your transfer and will update you shortly.',
          },
        },
      ]);
    },
  ]);
  const noop = () => undefined;
  await handleQueue(
    {
      queue: INVESTIGATION_QUEUE,
      messages: [
        {
          id: 'm',
          timestamp: new Date(),
          body: { workspaceId: DEMO_SCOPE.workspaceId, caseId: made.id },
          attempts: 1,
          ack: noop,
          retry: noop,
        },
      ],
      ackAll: noop,
      retryAll: noop,
    } as unknown as MessageBatch<unknown>,
    {
      EVIDENCE: createFakeR2().bucket,
      AI_PROFILES: '[]',
      CACHE: createFakeKv().kv,
    } as unknown as AppEnv,
    {
      db,
      config,
      now: () => NOW,
      fetch: operatorApi(cause.api),
      getProvider: async (name) => ({ profile: { name, model: 'scripted' }, provider }),
    },
  );
  return getCaseView(db, DEMO_SCOPE, made.id, ROLE_PERMISSIONS.admin);
}

describe('on-chain packs', () => {
  it.each(causes.map((c) => [c.name, c] as const))('%s', async (_name, cause) => {
    const view = await investigate(cause);
    if (view.view !== 'full') throw new Error('expected the full view');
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
    const timelineOf = async (name: string) => {
      const view = await investigate(byName(name));
      return (await getCaseTrace(db, DEMO_SCOPE, view.id)).timeline;
    };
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
