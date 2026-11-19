import { DEMO_BANK_BASE_URL } from '../demoBank/app';

const ID = '[A-Za-z0-9_-]{1,64}';
const SOURCE = 'demo-bank';

const field = (path: string, meaning: string, extra: Record<string, unknown> = {}) => ({
  path,
  meaning,
  ...extra,
});

const indexed = (
  list: string,
  count: number,
  members: [string, string, Record<string, unknown>?][],
) =>
  Array.from({ length: count }, (_, i) =>
    members.map(([name, meaning, extra]) => field(`${list}[${i}].${name}`, meaning, extra)),
  ).flat();

const caseId = (name: string) => ({ type: 'string', bind: { from: `case.${name}` } });

function tool(
  name: string,
  description: string,
  path: string,
  inputs: Record<string, unknown>,
  fields: unknown[],
  example: Record<string, unknown>,
  query: Record<string, unknown> = { customer_id: { from: 'case.customer_id' } },
) {
  return {
    definition: {
      name,
      description,
      connection: SOURCE,
      request: { method: 'GET', path, query },
      inputs,
      response: { example, fields, max_bytes: 16_384 },
      limits: { timeout_ms: 8000, per_minute: 120 },
    },
    sample: {},
  };
}

export const failedWithdrawalTools = [
  tool(
    'get_transaction',
    'Get the disputed transaction: reference, type, channel, amount in kobo, status, merchant or counterparty, city, IP country, device and time. Always call this first.',
    '/transactions/{transaction_id}',
    { transaction_id: caseId('transaction_id') },
    [
      field('transaction_id', 'ID of the transaction', { kind: 'identifier' }),
      field('reference', 'Transaction reference', { kind: 'identifier' }),
      field('type', 'Transaction type'),
      field('channel', 'Channel used'),
      field('amount_minor', 'Amount in kobo', { kind: 'money_minor' }),
      field('status', 'Transaction status'),
      field('merchant.merchant_id', 'Merchant ID, use it with get_merchant_info', {
        kind: 'identifier',
      }),
      field('merchant.name', 'Merchant name'),
      field('merchant.category', 'Merchant category'),
      field('merchant.flagged', 'Whether the merchant is flagged', { kind: 'boolean' }),
      field('counterparty.name', 'Counterparty name', { mask: 'name' }),
      field('counterparty.bank', 'Counterparty bank'),
      field('city', 'City of the transaction'),
      field('ip_country', 'Country of the IP address'),
      field('created_at', 'Time of the transaction in epoch milliseconds', { kind: 'timestamp' }),
    ],
    { transaction_id: 'txn_1', status: 'failed', amount_minor: 500000 },
  ),
  tool(
    'get_customer_profile',
    'Get the customer profile: segment, risk profile, account age, home city, disputes in the last 90 days, typical transaction amount and most used channels.',
    '/customers/{customer_id}/profile',
    { customer_id: caseId('customer_id'), transaction_id: caseId('transaction_id') },
    [
      field('segment', 'Customer segment'),
      field('risk_profile', 'Risk profile', { enum: ['low', 'medium', 'high'] }),
      field('account_age_days', 'Age of the account in days', { kind: 'number' }),
      field('home_city', 'Home city'),
      field('dispute_count_90d', 'Disputes in the last 90 days', { kind: 'number' }),
      field('typical_amount_minor', 'Median successful amount in kobo over 90 days', {
        kind: 'money_minor',
      }),
      field('transactions_90d', 'Transactions in the last 90 days', { kind: 'number' }),
      field('common_channels[0]', 'Most used channel'),
      field('common_channels[1]', 'Second most used channel'),
    ],
    { segment: 'retail', risk_profile: 'low' },
    {
      customer_id: { from: 'case.customer_id' },
      transaction_id: { from: 'case.transaction_id' },
    },
  ),
  tool(
    'get_customer_history',
    "List the customer's recent transactions, newest first: amount, merchant or counterparty, channel, city, status and time. Includes the disputed transaction.",
    '/customers/{customer_id}/history',
    { customer_id: caseId('customer_id') },
    indexed('transactions', 8, [
      ['transaction_id', 'Transaction ID', { kind: 'identifier' }],
      ['amount_minor', 'Amount in kobo', { kind: 'money_minor' }],
      ['merchant_name', 'Merchant or counterparty'],
      ['channel', 'Channel'],
      ['city', 'City'],
      ['status', 'Status'],
    ]),
    { 'transactions[0].status': 'successful' },
    { customer_id: { from: 'case.customer_id' } },
  ),
  tool(
    'get_ledger_entries',
    'List the ledger entries for the transaction (debit, credit, reversal, refund) with amounts and masked account references.',
    '/transactions/{transaction_id}/ledger',
    { transaction_id: caseId('transaction_id') },
    [
      field('summary.has_debit', 'Whether a debit entry exists', {
        kind: 'boolean',
        timeline: { order: 1, label: 'Debited from the customer' },
      }),
      field('summary.has_credit_or_reversal', 'Whether a credit, reversal or refund exists', {
        kind: 'boolean',
        timeline: { order: 3, label: 'Credited or returned' },
      }),
      ...indexed('entries', 4, [
        ['entry_type', 'Entry type: debit, credit, reversal or refund'],
        ['account_ref', 'Account reference', { mask: 'account' }],
        ['amount_minor', 'Amount in kobo', { kind: 'money_minor' }],
        ['posted_at', 'When it was posted', { kind: 'timestamp' }],
      ]),
    ],
    { 'summary.has_debit': true },
  ),
  tool(
    'get_settlement_status',
    'Get the settlement status of the transaction: settled, failed, pending or not applicable, the failure reason, and how many minutes old the transaction is.',
    '/transactions/{transaction_id}/settlement',
    { transaction_id: caseId('transaction_id') },
    [
      field('status', 'Settlement status', {
        timeline: { order: 2, label: 'Settled with the bank', reached_when: 'settled' },
      }),
      field('failure_reason', 'Why settlement failed'),
      field('settled_at', 'When it settled', { kind: 'timestamp' }),
      field('age_minutes', 'Minutes since the transaction', { kind: 'number' }),
    ],
    { status: 'failed', age_minutes: 120 },
  ),
  tool(
    'get_device_and_location',
    'Get the device used for the transaction (trusted or not, when it was first seen) and whether the transaction city matches the customer home city, plus the IP country.',
    '/transactions/{transaction_id}/device',
    { transaction_id: caseId('transaction_id') },
    [
      field('device.trusted', 'Whether the device is trusted', { kind: 'boolean' }),
      field('device_first_seen_within_24h', 'Whether the device was first seen within a day', {
        kind: 'boolean',
      }),
      field('transaction_city', 'City of the transaction'),
      field('home_city', 'Home city of the customer'),
      field('city_matches_home', 'Whether the cities match', { kind: 'boolean' }),
      field('ip_country', 'Country of the IP address'),
    ],
    { 'device.trusted': true, city_matches_home: true },
  ),
  tool(
    'get_merchant_info',
    'Get merchant details: name, category, dispute rate in basis points, whether it is flagged, and how many earlier successful purchases this customer made there.',
    '/merchants/{merchant_id}',
    {
      merchant_id: {
        type: 'string',
        pattern: ID,
        description: 'Merchant ID from get_transaction',
      },
    },
    [
      field('name', 'Merchant name'),
      field('category', 'Category'),
      field('country', 'Country'),
      field('dispute_rate_bps', 'Dispute rate in basis points', { kind: 'number' }),
      field('flagged', 'Whether the merchant is flagged', { kind: 'boolean' }),
      field('customer_prior_purchase_count', 'Earlier successful purchases by this customer', {
        kind: 'number',
      }),
    ],
    { flagged: false, dispute_rate_bps: 20 },
    {
      customer_id: { from: 'case.customer_id' },
      transaction_id: { from: 'case.transaction_id' },
    },
  ),
  tool(
    'find_related_transactions',
    'Find other transactions by the same customer close in time that share the merchant, the counterparty or the amount. Use it to spot duplicate charges. Each result says whether it came before or after the disputed one.',
    '/transactions/{transaction_id}/related',
    {
      transaction_id: caseId('transaction_id'),
      window_minutes: {
        type: 'integer',
        enum: [10, 30, 60, 1440],
        description: 'Look this many minutes before and after the transaction',
      },
    },
    [
      field('related_count', 'How many related transactions were found', { kind: 'number' }),
      ...indexed('related', 5, [
        ['transaction_id', 'Transaction ID', { kind: 'identifier' }],
        ['amount_minor', 'Amount in kobo', { kind: 'money_minor' }],
        ['status', 'Status'],
        ['same_amount', 'Same amount as the disputed one', { kind: 'boolean' }],
        ['same_merchant', 'Same merchant or counterparty', { kind: 'boolean' }],
        ['seconds_apart', 'Seconds from the disputed one', { kind: 'number' }],
        ['relation', 'Whether it came before or after'],
      ]),
    ],
    { related_count: 1 },
    {
      customer_id: { from: 'case.customer_id' },
      window_minutes: { input: 'window_minutes' },
    },
  ),
];

const AUTO = ['reverse_debit', 'refund_duplicate'];

const INSTRUCTIONS = `You investigate a disputed transaction.

Process:
- Always start with get_transaction. Then gather what you need: ledger entries, settlement status, device and location, customer profile and history, merchant info, and related transactions.
- Request all independent lookups together to save turns. Never guess. If a tool fails or returns nothing, say so and lower your confidence.

Classification guide. Pick the one outcome that fits the evidence:
- reverse_debit: a transfer, a debit entry exists, there is no credit or reversal, and the settlement failed or is still pending after a reasonable time.
- refund_duplicate: another successful transaction by the same customer, to the same merchant, for the same amount, inside the duplicate window of 10 minutes, and both were debited and settled. The later one is refunded. Same amount but far outside the window is not a duplicate.
- escalate_unauthorised: two or more signals of fraud: untrusted or newly seen device, city mismatch, foreign IP country, amount far above the customer's typical amount, first-time merchant, burst of activity. Set fraud_suspected to true when two or more signals are present.
- escalate_non_delivery: a settled payment to a merchant that is flagged or has a high dispute rate, and the customer says the goods or service never arrived.
- reject_legitimate: trusted device, home city, earlier purchases from the merchant, and a typical amount.
- manual_review: the evidence is insufficient or contradicts itself.

When you choose reverse_debit or refund_duplicate, cite at least two different tool results that support it, for example the ledger entries and the settlement status.`;

export const failedWithdrawalCaseType = {
  key: 'failed-withdrawal',
  name: 'Failed withdrawal and disputed charge',
  instructions: INSTRUCTIONS,
  sla_hours: 72,
  intake: {
    fields: [
      { key: 'transaction_id', label: 'Transaction', type: 'string', pattern: ID },
      { key: 'customer_id', label: 'Customer', type: 'string', pattern: ID },
      { key: 'amount_minor', label: 'Amount', type: 'money_minor' },
      {
        key: 'reason_code',
        label: 'Reason',
        type: 'enum',
        enum: ['unauthorised', 'duplicate', 'failed_transfer', 'not_received', 'other'],
      },
      {
        key: 'customer_notes',
        label: 'Customer notes',
        type: 'string',
        required: false,
        free_text: true,
        max_length: 2000,
      },
    ],
    amount_field: 'amount_minor',
    reference_field: 'transaction_id',
  },
  tools: failedWithdrawalTools.map((t) => ({ name: t.definition.name })),
  outcomes: [
    { key: 'reverse_debit', label: 'Reverse the debit', auto_eligible: true, adverse: false },
    { key: 'refund_duplicate', label: 'Refund the duplicate', auto_eligible: true, adverse: false },
    {
      key: 'escalate_unauthorised',
      label: 'Escalate: unauthorised payment',
      auto_eligible: false,
      adverse: false,
    },
    {
      key: 'escalate_non_delivery',
      label: 'Escalate: not delivered',
      auto_eligible: false,
      adverse: false,
    },
    {
      key: 'reject_legitimate',
      label: 'Reject: legitimate transaction',
      auto_eligible: false,
      adverse: true,
    },
    { key: 'manual_review', label: 'Manual review', auto_eligible: false, adverse: false },
  ],
  fallback_outcome: 'manual_review',
  actions: [
    {
      key: 'post_reversal',
      kind: 'external',
      on_outcome: 'reverse_debit',
      description: 'Return the money through the core banking system.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        transaction_id: { from: 'case.transaction_id' },
        amount_minor: { from: 'case.amount_minor' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
    },
    {
      key: 'post_refund',
      kind: 'external',
      on_outcome: 'refund_duplicate',
      description: 'Return the money through the core banking system.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        transaction_id: { from: 'case.transaction_id' },
        amount_minor: { from: 'case.amount_minor' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
    },
  ],
  rules: [
    {
      id: 'fraud_flag',
      when: { fact: 'decision.fraud_suspected', eq: true },
      then: { disposition: 'needs_review', reason: 'fraud_suspected' },
    },
    {
      id: 'above_value_cap',
      when: { fact: 'case.amount_minor', gt: 5_000_000 },
      then: { disposition: 'needs_review', reason: 'above_value_cap' },
    },
    {
      id: 'low_confidence',
      when: { fact: 'decision.confidence', lt: 0.9 },
      then: { disposition: 'needs_review', reason: 'low_confidence' },
    },
    {
      id: 'thin_evidence',
      when: { fact: 'evidence.count', lt: 2 },
      then: { disposition: 'needs_review', reason: 'insufficient_evidence' },
    },
    {
      id: 'rejection',
      when: { fact: 'decision.outcome', eq: 'reject_legitimate' },
      then: { disposition: 'needs_review', reason: 'rejection_needs_confirmation' },
    },
    {
      id: 'escalated',
      when: {
        fact: 'decision.outcome',
        in: ['escalate_unauthorised', 'escalate_non_delivery', 'manual_review'],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'confident_fix',
      when: { fact: 'decision.outcome', in: AUTO },
      then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
    },
  ],
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};

export const failedWithdrawalPack = {
  key: 'failed-withdrawal',
  name: 'Failed withdrawals and disputed charges',
  description:
    'Eight lookups against a bank API and one case type that classifies a disputed transaction and proposes a reversal, a refund, or a review.',
  connection: { key: SOURCE, base_url: DEMO_BANK_BASE_URL },
  tools: failedWithdrawalTools,
  case_type: failedWithdrawalCaseType,
};
