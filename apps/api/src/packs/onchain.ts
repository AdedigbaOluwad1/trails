const SOURCE = 'operator-api';
const OPERATOR_BASE_URL = 'https://api.operator.example';
const NETWORKS = ['tron', 'ethereum', 'solana'];
const HASH = '[A-Za-z0-9]{40,100}';
const USER = '[A-Za-z0-9_-]{3,40}';

const field = (path: string, meaning: string, extra: Record<string, unknown> = {}) => ({
  path,
  meaning,
  ...extra,
});

const bound = (name: string) => ({ type: 'string', bind: { from: `case.${name}` } });

function tool(
  name: string,
  description: string,
  path: string,
  inputs: Record<string, unknown>,
  fields: unknown[],
  example: Record<string, unknown>,
  query?: Record<string, unknown>,
) {
  return {
    definition: {
      name,
      description,
      connection: SOURCE,
      request: { method: 'GET', path, ...(query ? { query } : {}) },
      inputs,
      response: { example, fields, max_bytes: 16_384 },
      limits: { timeout_ms: 8000, per_minute: 120 },
    },
    sample: {},
  };
}

const chainFields = (sent: number, confirmed: number) => [
  field('data.status', 'Whether the transfer succeeded on chain', {
    enum: ['success', 'failed'],
    timeline: { order: sent, label: 'Sent on chain', reached_when: 'success' },
  }),
  field('data.confirmations', 'Blocks built on top of the transfer so far', { kind: 'number' }),
  field('data.confirmations_required', 'Confirmations the operator waits for on this network', {
    kind: 'number',
  }),
  field('data.finalized', 'True once confirmations reach the required number', {
    kind: 'boolean',
    timeline: { order: confirmed, label: 'Confirmed on chain' },
  }),
  field('data.from_address', 'Address that sent the funds'),
  field('data.to_address', 'Address that received the funds'),
  field('data.token', 'Token that moved, for example USDT'),
  field('data.token_contract', 'Contract of the token that moved'),
  field('data.amount_cents', 'Amount that moved, in cents', { kind: 'money_minor' }),
  field('data.age_minutes', 'Minutes since the block was produced', { kind: 'number' }),
];

const chainExample = { data: { status: 'success', confirmations: 25, finalized: true } };

const holdsTool = tool(
  'get_screening_status',
  "Screening and compliance holds on the customer. Returns how many holds are active, the broad class of the latest one, and the only wording support may use about it. The class is for routing: a compliance class means an AML or sanctions review, and nothing about it may ever reach the customer. Never state, guess or hint at a hold's reason in the customer message; use latest_customer_message as written.",
  '/v1/users/{user_id}/holds',
  { user_id: bound('user_id') },
  [
    field('data.active_count', 'Holds active right now', { kind: 'number' }),
    field('data.latest_reason_class', 'Broad class of the latest active hold', {
      enum: ['none', 'compliance', 'kyc', 'limit', 'asset'],
    }),
    field('data.latest_subject_id', 'Hash or id of the item the latest hold is on', {
      kind: 'identifier',
    }),
    field('data.latest_customer_message', 'The only wording support may share about the hold'),
  ],
  { data: { active_count: 0, latest_reason_class: 'none' } },
);

const ledgerTool = tool(
  'get_wallet_ledger',
  "The customer's wallet ledger for a window of hours, newest first, with a summary of whether credits, debits and reversals exist. Use it to prove that a deposit was credited, that a withdrawal was debited, or that a failed withdrawal was refunded. A credit or reversal in the ledger is money the customer already has.",
  '/v1/users/{user_id}/wallet/ledger',
  {
    user_id: bound('user_id'),
    window_hours: {
      type: 'string',
      description: 'How far back to look, in hours. 72 covers most cases; 720 for older ones.',
      pattern: '[0-9]{1,5}',
    },
  },
  [
    field('data.summary.has_credit', 'A credit exists in the window', { kind: 'boolean' }),
    field('data.summary.has_debit', 'A debit exists in the window', { kind: 'boolean' }),
    field('data.summary.has_reversal', 'A reversal or refund exists in the window', {
      kind: 'boolean',
    }),
    field('data.entries[0].type', 'Newest entry type', {
      enum: ['credit', 'debit', 'hold', 'release', 'reversal', 'fee'],
    }),
    field('data.entries[0].amount_minor', 'Newest entry amount, in cents', {
      kind: 'money_minor',
    }),
    field(
      'data.entries[0].reference',
      'What the newest entry is for: a deposit, withdrawal or fee id',
      {
        kind: 'identifier',
      },
    ),
  ],
  { data: { summary: { has_credit: true } } },
  { window_hours: { input: 'window_hours' } },
);

const SHARED_RULES = [
  {
    id: 'fraud_flag',
    when: { fact: 'decision.fraud_suspected', eq: true },
    then: { disposition: 'needs_review', reason: 'fraud_suspected' },
  },
  {
    id: 'active_hold',
    description: 'Any active hold goes to a person',
    when: { fact: 'tool.get_screening_status.data.active_count', gt: 0 },
    then: { disposition: 'needs_review', reason: 'agent_escalated' },
  },
  {
    id: 'above_value_cap',
    when: { fact: 'case.amount_minor', gt: 500_000_000 },
    then: { disposition: 'needs_review', reason: 'above_value_cap' },
  },
  {
    id: 'low_confidence',
    when: { fact: 'decision.confidence', lt: 0.85 },
    then: { disposition: 'needs_review', reason: 'low_confidence' },
  },
  {
    id: 'thin_evidence',
    when: { fact: 'evidence.count', lt: 2 },
    then: { disposition: 'needs_review', reason: 'insufficient_evidence' },
  },
];

const SENSITIVE = { fact: 'tool.get_screening_status.data.latest_reason_class', eq: 'compliance' };

const intakeCommon = [
  { key: 'user_id', label: 'Customer', type: 'string', pattern: USER },
  { key: 'network', label: 'Network', type: 'enum', enum: NETWORKS },
  { key: 'token', label: 'Token', type: 'enum', enum: ['USDT', 'USDC'] },
  { key: 'amount_minor', label: 'Amount (cents)', type: 'money_minor' },
  {
    key: 'customer_notes',
    label: 'What the customer said',
    type: 'string',
    free_text: true,
    max_length: 2000,
    required: false,
  },
];

export const onchainDepositTools = [
  tool(
    'get_chain_tx',
    "The chain's own record of the transfer the customer cites, read from the operator's node or indexer: whether it succeeded, how many confirmations it has against the number the operator waits for, which address received it, which token contract moved and how much. This is the independent truth about whether money moved and where it went. A lookup that answers not found means the hash does not exist on this network: the customer may have the wrong hash or the wrong network.",
    '/chain/{network}/tx/{tx_hash}',
    { network: bound('network'), tx_hash: bound('tx_hash') },
    chainFields(1, 2),
    chainExample,
  ),
  tool(
    'get_deposit_by_hash',
    "The operator's own deposit record for the hash. found false means the operator never booked the transfer, which is not the same as a failed lookup. status says how far the deposit got: detected, confirming, credited, held by screening, returned, or rejected as an unsupported asset.",
    '/v1/deposits/by-hash/{tx_hash}',
    { tx_hash: bound('tx_hash') },
    [
      field('data.found', 'Whether the operator booked this hash at all', {
        kind: 'boolean',
        timeline: { order: 3, label: 'Seen by the operator' },
      }),
      field('data.status', 'How far the deposit got', {
        timeline: { order: 4, label: 'Credited to the wallet', reached_when: 'credited' },
        enum: [
          'not_booked',
          'detected',
          'confirming',
          'credited',
          'held',
          'returned',
          'unsupported_asset',
        ],
      }),
      field('data.amount_cents', 'Amount the operator saw, in cents', { kind: 'money_minor' }),
      field('data.fee_cents', 'Deposit fee charged, in cents', { kind: 'money_minor' }),
      field('data.credited_cents', 'Amount credited to the wallet, in cents', {
        kind: 'money_minor',
      }),
      field('data.credited_at', 'When it was credited', { kind: 'timestamp' }),
    ],
    { data: { found: true, status: 'credited' } },
    { user_id: { from: 'case.user_id' } },
  ),
  tool(
    'get_deposit_addresses',
    "The customer's address book: the address they should use today for each network and token, the addresses they used before that were retired, and the network and token pairs the operator supports. Compare the chain's receiving address with these. A match on a current address is the customer's deposit. A match on a retired address is the customer's money sent to an address the operator no longer watches, which a person must recover. No match at all means the transfer did not go to this customer.",
    '/v1/users/{user_id}/deposit-addresses',
    { user_id: bound('user_id') },
    [
      field('data.tron_usdt', 'Current address for USDT on TRON'),
      field('data.ethereum_usdt', 'Current address for USDT on Ethereum'),
      field('data.solana_usdc', 'Current address for USDC on Solana'),
      field('data.retired_tron_usdt', 'Retired address for USDT on TRON, if any'),
      field('data.retired_ethereum_usdt', 'Retired address for USDT on Ethereum, if any'),
      field('data.retired_solana_usdc', 'Retired address for USDC on Solana, if any'),
      field('data.supported_pairs', 'Network and token pairs the operator accepts'),
    ],
    { data: { tron_usdt: 'TXyz' } },
  ),
  holdsTool,
  ledgerTool,
];

const DEPOSIT_INSTRUCTIONS = `You investigate an on-chain stablecoin deposit that the customer says never reached their wallet.

Process:
- Call get_chain_tx and get_deposit_by_hash together. Then call get_deposit_addresses and get_screening_status together. Call get_wallet_ledger with window 72 or more when the deposit was booked or credited.
- The chain is the truth about whether the transfer happened and where it went. The operator's deposit record is the truth about whether it was booked and credited.
- Compare the chain's to_address with the customer's current and retired addresses for that network and token.
- A token and network pair that is not in supported_pairs is an unsupported asset.
- Never guess. If a lookup fails, say so and lower your confidence. Never mention a hold's reason.

Pick the one outcome that fits:
- credit_deposit: the chain shows success and finalized, to_address is the customer's current address, and the operator never booked it (found is false) or it is stuck at detected. Cite get_chain_tx and get_deposit_by_hash.
- wait_for_confirmations: the chain shows success but finalized is false, or the deposit is confirming.
- already_credited: the deposit is credited and the ledger shows the credit.
- retired_address: to_address is one of the customer's retired addresses. A person recovers it.
- not_our_address: to_address is neither a current nor a retired address of this customer.
- unsupported_asset: the token and network pair is not supported, or the deposit is booked as unsupported_asset. A person handles recovery.
- not_found_on_chain: get_chain_tx answers not found for this hash on this network.
- screening_hold: the deposit is held or returned, or the customer has an active hold. Use only latest_customer_message when talking about it.
- manual_review: the evidence is insufficient or contradicts itself.

When you choose credit_deposit, cite at least two different tool results.`;

export const onchainDepositCaseType = {
  key: 'onchain-deposit',
  name: 'On-chain deposit not credited',
  instructions: DEPOSIT_INSTRUCTIONS,
  sla_hours: 48,
  intake: {
    currency: 'USD',
    fields: [
      ...intakeCommon.slice(0, 1),
      { key: 'tx_hash', label: 'Transaction hash', type: 'string', pattern: HASH },
      ...intakeCommon.slice(1),
    ],
    amount_field: 'amount_minor',
    reference_field: 'tx_hash',
  },
  tools: onchainDepositTools.map((t) => ({
    name: t.definition.name,
    required: t.definition.name !== 'get_wallet_ledger',
  })),
  outcomes: [
    { key: 'credit_deposit', label: 'Credit the deposit', auto_eligible: true, adverse: false },
    {
      key: 'wait_for_confirmations',
      label: 'Waiting for confirmations',
      auto_eligible: true,
      adverse: false,
    },
    { key: 'already_credited', label: 'Already credited', auto_eligible: true, adverse: false },
    {
      key: 'retired_address',
      label: 'Sent to a retired address',
      auto_eligible: false,
      adverse: false,
    },
    {
      key: 'not_our_address',
      label: 'Not sent to this customer',
      auto_eligible: false,
      adverse: true,
    },
    { key: 'unsupported_asset', label: 'Unsupported asset', auto_eligible: false, adverse: true },
    { key: 'not_found_on_chain', label: 'Not found on chain', auto_eligible: false, adverse: true },
    { key: 'screening_hold', label: 'Held by screening', auto_eligible: false, adverse: true },
    { key: 'manual_review', label: 'Manual review', auto_eligible: false, adverse: false },
  ],
  fallback_outcome: 'manual_review',
  sensitive_when: SENSITIVE,
  actions: [
    {
      key: 'credit_deposit',
      kind: 'external',
      on_outcome: 'credit_deposit',
      description: 'Book and credit the on-chain deposit to the customer wallet.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        user_id: { from: 'case.user_id' },
        tx_hash: { from: 'case.tx_hash' },
        network: { from: 'case.network' },
        amount_minor: { from: 'case.amount_minor' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
      confirm_with: {
        tool: 'get_deposit_by_hash',
        expect: { path: 'data.status', eq: 'credited' },
      },
    },
  ],
  rules: [
    ...SHARED_RULES,
    {
      id: 'chain_not_final',
      description: 'Never credit a transfer the chain has not finalized',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'credit_deposit' },
          { fact: 'tool.get_chain_tx.data.finalized', neq: true },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'already_booked',
      description: 'Never credit a deposit the operator already credited',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'credit_deposit' },
          { fact: 'tool.get_deposit_by_hash.data.status', eq: 'credited' },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'confident_fix',
      when: {
        fact: 'decision.outcome',
        in: ['credit_deposit', 'wait_for_confirmations', 'already_credited'],
      },
      then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
    },
  ],
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};

export const onchainWithdrawalTools = [
  tool(
    'get_withdrawal',
    "The operator's record of the withdrawal the customer asked for: its status (requested, broadcast, confirmed, failed or refunded), the destination address the customer entered, network, token, amount, fee, the transaction hash once broadcast, why it failed if it did, and how many minutes old it is. Always call this first: the hash it returns is what you look up on chain.",
    '/v1/withdrawals/{withdrawal_id}',
    { withdrawal_id: bound('withdrawal_id') },
    [
      field('data.status', 'How far the withdrawal got', {
        timeline: { order: 1, label: 'Requested by the customer' },
        enum: ['requested', 'broadcast', 'confirmed', 'failed', 'refunded'],
      }),
      field('data.network', 'Network it was sent on'),
      field('data.token', 'Token sent'),
      field('data.to_address', 'Destination address the customer entered'),
      field('data.amount_cents', 'Amount sent, in cents', { kind: 'money_minor' }),
      field('data.fee_cents', 'Network and service fee, in cents', { kind: 'money_minor' }),
      field('data.tx_hash', 'Transaction hash once broadcast', {
        timeline: { order: 2, label: 'Sent on chain' },
      }),
      field('data.failure_reason', 'Why it failed, if it did'),
      field('data.refunded', 'Whether the amount was credited back', { kind: 'boolean' }),
      field('data.age_minutes', 'Minutes since the customer requested it', { kind: 'number' }),
    ],
    { data: { status: 'confirmed', tx_hash: 'abc' } },
    { user_id: { from: 'case.user_id' } },
  ),
  tool(
    'get_chain_tx',
    "The chain's own record of the withdrawal transaction, read from the operator's node or indexer. Pass the network and the tx_hash from get_withdrawal. It says whether the transfer succeeded, how many confirmations it has, and which address received it. If it succeeded, is finalized, and to_address equals the destination the customer entered, the money was delivered to that address; whether that address belongs to who the customer thinks is outside the operator's control. A not found answer for a broadcast withdrawal means the transaction was dropped.",
    '/chain/{network}/tx/{tx_hash}',
    {
      network: { type: 'string', enum: NETWORKS, description: 'Network from get_withdrawal' },
      tx_hash: { type: 'string', pattern: HASH, description: 'tx_hash from get_withdrawal' },
    },
    chainFields(2, 3),
    chainExample,
  ),
  holdsTool,
  ledgerTool,
];

const WITHDRAWAL_INSTRUCTIONS = `You investigate an on-chain stablecoin withdrawal that the customer says never arrived at the destination they entered.

Process:
- Call get_withdrawal first. If it has a tx_hash, call get_chain_tx with its network and tx_hash. Call get_screening_status and get_wallet_ledger (window 72 or more) together.
- The chain is the truth about whether the money left and where it went. The operator's withdrawal record is the truth about what the customer asked for and whether it was refunded.
- Never guess. If a lookup fails, say so and lower your confidence. Never mention a hold's reason.

Pick the one outcome that fits:
- delivered_on_chain: the chain shows success and finalized, and to_address equals the destination on the withdrawal. The customer gets the hash as proof. Cite get_withdrawal and get_chain_tx.
- wait_for_confirmations: broadcast and the chain shows success but finalized is false.
- refund_failed_withdrawal: the withdrawal failed or the broadcast transaction is not found on chain, refunded is false, and the ledger shows no reversal for it.
- already_refunded: the withdrawal failed and refunded is true or the ledger shows the reversal.
- stuck_in_queue: status is requested for more than 60 minutes and there is no tx_hash. A person pushes it through.
- screening_hold: the customer has an active hold. Use only latest_customer_message when talking about it.
- manual_review: the evidence is insufficient or contradicts itself, for example a chain to_address that differs from the destination.

When you choose refund_failed_withdrawal, cite at least two different tool results.`;

export const onchainWithdrawalCaseType = {
  key: 'onchain-withdrawal',
  name: 'On-chain withdrawal not received',
  instructions: WITHDRAWAL_INSTRUCTIONS,
  sla_hours: 48,
  intake: {
    currency: 'USD',
    fields: [
      ...intakeCommon.slice(0, 1),
      {
        key: 'withdrawal_id',
        label: 'Withdrawal',
        type: 'string',
        pattern: '[A-Za-z0-9_-]{3,40}',
      },
      ...intakeCommon.slice(1),
    ],
    amount_field: 'amount_minor',
    reference_field: 'withdrawal_id',
  },
  tools: onchainWithdrawalTools.map((t) => ({
    name: t.definition.name,
    required:
      t.definition.name === 'get_withdrawal' || t.definition.name === 'get_screening_status',
  })),
  outcomes: [
    {
      key: 'delivered_on_chain',
      label: 'Delivered on chain',
      auto_eligible: false,
      adverse: true,
    },
    {
      key: 'wait_for_confirmations',
      label: 'Waiting for confirmations',
      auto_eligible: true,
      adverse: false,
    },
    {
      key: 'refund_failed_withdrawal',
      label: 'Refund the failed withdrawal',
      auto_eligible: true,
      adverse: false,
    },
    { key: 'already_refunded', label: 'Already refunded', auto_eligible: true, adverse: false },
    {
      key: 'stuck_in_queue',
      label: 'Stuck before broadcast',
      auto_eligible: false,
      adverse: false,
    },
    { key: 'screening_hold', label: 'Held by screening', auto_eligible: false, adverse: true },
    { key: 'manual_review', label: 'Manual review', auto_eligible: false, adverse: false },
  ],
  fallback_outcome: 'manual_review',
  sensitive_when: SENSITIVE,
  actions: [
    {
      key: 'refund_withdrawal',
      kind: 'external',
      on_outcome: 'refund_failed_withdrawal',
      description: 'Credit the failed withdrawal back to the customer wallet.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        user_id: { from: 'case.user_id' },
        withdrawal_id: { from: 'case.withdrawal_id' },
        amount_minor: { from: 'case.amount_minor' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
      confirm_with: { tool: 'get_withdrawal', expect: { path: 'data.status', eq: 'refunded' } },
    },
  ],
  rules: [
    ...SHARED_RULES,
    {
      id: 'refund_only_when_failed',
      description: 'Never refund a withdrawal the operator does not record as failed',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'refund_failed_withdrawal' },
          { fact: 'tool.get_withdrawal.data.status', neq: 'failed' },
          { fact: 'tool.get_withdrawal.data.status', neq: 'broadcast' },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'refund_never_twice',
      description: 'Never refund a withdrawal that was already refunded',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'refund_failed_withdrawal' },
          { fact: 'tool.get_withdrawal.data.refunded', eq: true },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'confident_fix',
      when: {
        fact: 'decision.outcome',
        in: ['wait_for_confirmations', 'refund_failed_withdrawal', 'already_refunded'],
      },
      then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
    },
  ],
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};

export const onchainDepositPack = {
  key: 'onchain-deposit',
  name: 'On-chain deposits not credited',
  description:
    "Five read-only lookups against the operator's own API and chain indexer, and a case type that tells apart a missing credit, unfinished confirmations, a retired or foreign address, an unsupported asset, a hash that is not on chain and a screening hold.",
  connection: { key: SOURCE, base_url: OPERATOR_BASE_URL },
  tools: onchainDepositTools,
  case_type: onchainDepositCaseType,
};

export const onchainWithdrawalPack = {
  key: 'onchain-withdrawal',
  name: 'On-chain withdrawals not received',
  description:
    "Four read-only lookups against the operator's own API and chain indexer, and a case type that proves delivery with the chain record or refunds a withdrawal that failed or was dropped.",
  connection: { key: SOURCE, base_url: OPERATOR_BASE_URL },
  tools: onchainWithdrawalTools,
  case_type: onchainWithdrawalCaseType,
};
