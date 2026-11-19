export const SOURCE = 'operator-api';
export const OPERATOR_BASE_URL = 'https://api.operator.example';
export const USER = '[A-Za-z0-9_-]{3,40}';

export const field = (path: string, meaning: string, extra: Record<string, unknown> = {}) => ({
  path,
  meaning,
  ...extra,
});

export const bound = (name: string) => ({ type: 'string', bind: { from: `case.${name}` } });

export function tool(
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

export const holdsTool = tool(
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

export const ledgerTool = tool(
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

export const SHARED_RULES = [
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

export const SENSITIVE = {
  fact: 'tool.get_screening_status.data.latest_reason_class',
  eq: 'compliance',
};
