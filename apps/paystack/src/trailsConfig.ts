const ID = '[A-Za-z0-9_-]{1,64}';
export const CONNECTION = 'paystack';
export const ACTION_ENDPOINT = 'paystack_actions';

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

const fromCase = (name: string) => ({
  type: 'string',
  pattern: ID,
  bind: { from: `case.${name}` },
});
const customerQuery = { customer: { from: 'case.customer_id' } };

function tool(
  name: string,
  description: string,
  path: string,
  inputs: Record<string, unknown>,
  fields: unknown[],
  example: Record<string, unknown>,
  query: Record<string, unknown> = customerQuery,
) {
  return {
    definition: {
      name,
      description,
      connection: CONNECTION,
      request: { method: 'GET', path, query },
      inputs,
      response: { example, fields, max_bytes: 16_384 },
      limits: { timeout_ms: 8000, per_minute: 120 },
    },
  };
}

const txnInput = { transaction_id: fromCase('transaction_id') };

export const paystackTools = [
  tool(
    'get_transaction',
    'Get the disputed Paystack transaction: reference, channel, amount in kobo, status, gateway response, merchant, city, IP country and time. Always call this first.',
    '/transactions/{transaction_id}',
    txnInput,
    [
      field('transaction_id', 'Transaction reference', { kind: 'identifier' }),
      field('channel', 'Payment channel'),
      field('amount_minor', 'Amount in kobo', { kind: 'money_minor' }),
      field('status', 'Transaction status: success, failed or abandoned'),
      field('gateway_response', 'Response from the gateway or issuer'),
      field('merchant.merchant_id', 'Merchant id, use it with get_merchant_info', {
        kind: 'identifier',
      }),
      field('merchant.name', 'Merchant name'),
      field('merchant.category', 'Merchant category'),
      field('merchant.flagged', 'Whether the merchant is flagged', { kind: 'boolean' }),
      field('card_last4', 'Last four digits of the card', { mask: 'last4' }),
      field('city', 'City of the transaction'),
      field('ip_country', 'Country of the IP address'),
      field('created_at', 'Time of the transaction in epoch milliseconds', { kind: 'timestamp' }),
    ],
    { transaction_id: 'PSK_000001', status: 'failed', amount_minor: 4500000 },
  ),
  tool(
    'get_ledger_entries',
    'List the ledger entries for the transaction (debit, credit, reversal, refund) with amounts and masked account references.',
    '/transactions/{transaction_id}/ledger',
    txnInput,
    [
      field('summary.has_debit', 'Whether the customer was debited', { kind: 'boolean' }),
      field('summary.has_credit_or_reversal', 'Whether a credit, reversal or refund exists', {
        kind: 'boolean',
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
    'Get the settlement status: settled, failed, pending or not applicable, the failure reason, and how many minutes old the transaction is.',
    '/transactions/{transaction_id}/settlement',
    txnInput,
    [
      field('status', 'Settlement status'),
      field('failure_reason', 'Why settlement failed'),
      field('settled_at', 'When it settled', { kind: 'timestamp' }),
      field('age_minutes', 'Minutes since the transaction', { kind: 'number' }),
    ],
    { status: 'failed', age_minutes: 120 },
  ),
  tool(
    'get_refund_status',
    'Check whether a refund exists for the transaction and its state: pending, processed or failed.',
    '/transactions/{transaction_id}/refund',
    txnInput,
    [
      field('has_refund', 'Whether a refund was created', { kind: 'boolean' }),
      field('status', 'Refund status'),
      field('amount_minor', 'Refund amount in kobo', { kind: 'money_minor' }),
      field('created_at', 'When the refund was created', { kind: 'timestamp' }),
    ],
    { has_refund: true, status: 'pending' },
  ),
  tool(
    'get_device_and_location',
    'Get whether the device used is trusted, whether it was first seen within a day, and whether the transaction city matches the customer home city, plus the IP country.',
    '/transactions/{transaction_id}/device',
    txnInput,
    [
      field('device.trusted', 'Whether the device is trusted', { kind: 'boolean' }),
      field('device_first_seen_within_24h', 'Whether the device is new', { kind: 'boolean' }),
      field('transaction_city', 'City of the transaction'),
      field('home_city', 'Home city of the customer'),
      field('city_matches_home', 'Whether the cities match', { kind: 'boolean' }),
      field('ip_country', 'Country of the IP address'),
    ],
    { 'device.trusted': true, city_matches_home: true },
  ),
  tool(
    'get_customer_profile',
    'Get the customer profile: segment, risk profile, account age, home city, disputes in the last 90 days, typical successful amount and transaction count.',
    '/customers/{customer_id}/profile',
    { customer_id: fromCase('customer_id') },
    [
      field('segment', 'Customer segment'),
      field('risk_profile', 'Risk profile', { enum: ['low', 'medium', 'high'] }),
      field('account_age_days', 'Age of the account in days', { kind: 'number' }),
      field('home_city', 'Home city'),
      field('dispute_count_90d', 'Disputes in the last 90 days', { kind: 'number' }),
      field('typical_amount_minor', 'Median successful amount in kobo', { kind: 'money_minor' }),
      field('transactions_90d', 'Transactions in the last 90 days', { kind: 'number' }),
    ],
    { segment: 'retail', risk_profile: 'low' },
  ),
  tool(
    'get_merchant_info',
    'Get merchant details: name, category, dispute rate in basis points, whether it is flagged, and how many earlier successful purchases this customer made there.',
    '/merchants/{merchant_id}',
    {
      merchant_id: {
        type: 'string',
        pattern: ID,
        description: 'Merchant id from get_transaction',
      },
    },
    [
      field('name', 'Merchant name'),
      field('category', 'Category'),
      field('dispute_rate_bps', 'Dispute rate in basis points', { kind: 'number' }),
      field('flagged', 'Whether the merchant is flagged', { kind: 'boolean' }),
      field('customer_prior_purchase_count', 'Earlier successful purchases by this customer', {
        kind: 'number',
      }),
    ],
    { flagged: false, dispute_rate_bps: 20 },
  ),
  tool(
    'find_related_transactions',
    'Find other transactions by the same customer close in time that share the merchant or the amount. Use it to spot duplicate charges. Each result says whether it came before or after the disputed one.',
    '/transactions/{transaction_id}/related',
    {
      ...txnInput,
      window_minutes: {
        type: 'integer',
        enum: [10, 30, 60, 1440],
        description: 'Look this many minutes before and after the transaction',
      },
    },
    [
      field('related_count', 'How many related transactions were found', { kind: 'number' }),
      ...indexed('related', 5, [
        ['transaction_id', 'Transaction reference', { kind: 'identifier' }],
        ['amount_minor', 'Amount in kobo', { kind: 'money_minor' }],
        ['status', 'Status'],
        ['same_amount', 'Same amount as the disputed one', { kind: 'boolean' }],
        ['same_merchant', 'Same merchant', { kind: 'boolean' }],
        ['seconds_apart', 'Seconds from the disputed one', { kind: 'number' }],
        ['relation', 'Whether it came before or after'],
      ]),
    ],
    { related_count: 1 },
    { ...customerQuery, window_minutes: { input: 'window_minutes' } },
  ),
];

const INSTRUCTIONS = `You investigate a payment dispute raised by a Paystack customer.

Process:
- Always start with get_transaction. Then gather what you need: ledger entries, settlement status, refund status, device and location, customer profile, merchant info, and related transactions.
- Request all independent lookups together to save turns. Never guess. If a tool fails or returns nothing, say so and lower your confidence.

Pick the one outcome that fits the evidence:
- refund_failed_charge: the transaction status is failed, the customer was debited, there is no credit, reversal or refund, and settlement failed or is pending.
- refund_duplicate: another successful transaction by the same customer to the same merchant for the same amount within 10 minutes, both debited and settled. The later one is refunded.
- release_stuck_refund: a refund exists but is pending or failed while the original payment was settled.
- escalate_unauthorised: two or more fraud signals: untrusted or new device, city mismatch, foreign IP country, amount far above the typical amount, first purchase at a flagged merchant. Set fraud_suspected to true when two or more signals are present.
- reject_legitimate: trusted device, home city, earlier purchases from the merchant, typical amount, and no fraud signals.
- manual_review: the evidence is insufficient or contradicts itself.

When you choose a refund outcome, cite at least two different tool results that support it.`;

export const paystackCaseType = {
  key: 'payment-dispute',
  name: 'Payment dispute',
  instructions: INSTRUCTIONS,
  sla_hours: 48,
  intake: {
    fields: [
      { key: 'transaction_id', label: 'Transaction', type: 'string', pattern: ID },
      { key: 'customer_id', label: 'Customer', type: 'string', pattern: ID },
      { key: 'amount_minor', label: 'Amount', type: 'money_minor' },
      {
        key: 'reason_code',
        label: 'Reason',
        type: 'enum',
        enum: ['failed_charge', 'duplicate', 'unauthorised', 'refund_not_received', 'other'],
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
  tools: paystackTools.map((t) => ({ name: t.definition.name })),
  outcomes: [
    { key: 'refund_failed_charge', label: 'Refund the failed charge', auto_eligible: true },
    { key: 'refund_duplicate', label: 'Refund the duplicate', auto_eligible: true },
    { key: 'release_stuck_refund', label: 'Release the stuck refund', auto_eligible: true },
    { key: 'escalate_unauthorised', label: 'Escalate: unauthorised payment', auto_eligible: false },
    { key: 'reject_legitimate', label: 'Reject: legitimate transaction', auto_eligible: false },
    { key: 'manual_review', label: 'Manual review', auto_eligible: false },
  ],
  fallback_outcome: 'manual_review',
  actions: ['refund_failed_charge', 'refund_duplicate', 'release_stuck_refund'].map((outcome) => ({
    key: `post_${outcome}`,
    kind: 'external',
    on_outcome: outcome,
    description: 'Return the money to the customer through Paystack.',
    delivery: { type: 'webhook', endpoint: ACTION_ENDPOINT },
    params: {
      transaction_id: { from: 'case.transaction_id' },
      amount_minor: { from: 'case.amount_minor' },
      reference: { from: 'action.id' },
    },
    confirm_with: {
      tool: 'get_ledger_entries',
      expect: { path: 'summary.has_credit_or_reversal', eq: true },
    },
    requires_approval: true,
  })),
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
      id: 'escalated',
      when: {
        fact: 'decision.outcome',
        in: ['escalate_unauthorised', 'reject_legitimate', 'manual_review'],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'confident_fix',
      when: {
        fact: 'decision.outcome',
        in: ['refund_failed_charge', 'refund_duplicate', 'release_stuck_refund'],
      },
      then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
    },
  ],
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};
