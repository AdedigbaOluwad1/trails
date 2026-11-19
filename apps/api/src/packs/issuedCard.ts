import {
  bound,
  field,
  holdsTool,
  OPERATOR_BASE_URL,
  SENSITIVE,
  SHARED_RULES,
  SOURCE,
  tool,
  USER,
} from './operator';

const ID = '[A-Za-z0-9_-]{3,40}';

export const CLAIM_TYPES = [
  'not_recognised',
  'charged_twice',
  'not_received',
  'cancelled_or_returned',
  'amount_differs',
] as const;

export const issuedCardTools = [
  tool(
    'get_card_transaction',
    "The issuer processor's record of the card transaction the customer disputes: when it was authorised and cleared, for how much, at which merchant and merchant category, how the card was used (chip, contactless, online, keyed), whether 3-D Secure authenticated it, how many identical charges hit the card within a day, whether the merchant has already refunded it, and the last day the issuer can raise a dispute with the card scheme for it. Card numbers only ever come back as the last four digits.",
    '/v1/cards/{card_id}/transactions/{transaction_id}',
    { card_id: bound('card_id'), transaction_id: bound('transaction_id') },
    [
      field('data.status', 'Where the transaction is', {
        enum: ['authorised', 'cleared', 'reversed', 'declined'],
        timeline: { order: 1, label: 'Authorised' },
      }),
      field('data.cleared_at', 'When it cleared', {
        kind: 'timestamp',
        timeline: { order: 2, label: 'Cleared and settled' },
      }),
      field('data.amount_cents', 'Authorised amount, in minor units', { kind: 'money_minor' }),
      field('data.cleared_amount_cents', 'Cleared amount, in minor units', {
        kind: 'money_minor',
      }),
      field('data.merchant_id', 'Merchant id, use it with get_merchant', { kind: 'identifier' }),
      field('data.merchant_name', 'Merchant name as it appears on the statement'),
      field('data.mcc', 'Merchant category code'),
      field('data.entry_mode', 'How the card was used', {
        enum: ['chip', 'contactless', 'ecommerce', 'manual', 'recurring'],
      }),
      field('data.three_ds', 'Whether 3-D Secure authenticated an online payment', {
        enum: ['authenticated', 'attempted', 'not_used'],
      }),
      field('data.card_last4', 'Last four digits of the card', { mask: 'last4' }),
      field(
        'data.duplicate_count',
        'Identical charges on this card from this merchant within a day',
        {
          kind: 'number',
        },
      ),
      field('data.merchant_refund_posted', 'Whether the merchant has already refunded it', {
        kind: 'boolean',
        timeline: { order: 3, label: 'Refunded by the merchant' },
      }),
      field('data.dispute_deadline', 'Last day the issuer can raise a scheme dispute for it', {
        kind: 'timestamp',
      }),
    ],
    { data: { status: 'cleared', card_last4: '4821' } },
    { user_id: { from: 'case.user_id' } },
  ),
  tool(
    'get_card_status',
    'The card itself: active, frozen, reported lost or stolen, or closed, and when it was reported. A charge made after the card was reported lost or stolen is the clearest sign of fraud.',
    '/v1/cards/{card_id}',
    { card_id: bound('card_id') },
    [
      field('data.status', 'Card status', {
        enum: ['active', 'frozen', 'reported_lost', 'reported_stolen', 'closed'],
      }),
      field('data.reported_at', 'When the customer reported it lost or stolen', {
        kind: 'timestamp',
      }),
      field('data.last4', 'Last four digits of the card', { mask: 'last4' }),
    ],
    { data: { status: 'active' } },
  ),
  tool(
    'get_card_activity',
    "The customer's own recent use of the card: whether they paid this merchant successfully before, how many online payments they authenticated with 3-D Secure in the last 90 days, and from how many devices. History with the same merchant on the same device weakens a claim of not recognising the charge.",
    '/v1/cards/{card_id}/activity',
    {
      card_id: bound('card_id'),
      merchant_id: {
        type: 'string',
        pattern: ID,
        description: 'merchant_id from get_card_transaction',
      },
    },
    [
      field('data.paid_this_merchant_before', 'Earlier undisputed payments to this merchant', {
        kind: 'boolean',
      }),
      field('data.authenticated_payments_90d', 'Online payments authenticated in 90 days', {
        kind: 'number',
      }),
      field('data.devices_90d', 'Devices used in 90 days', { kind: 'number' }),
    ],
    { data: { paid_this_merchant_before: false } },
    { merchant_id: { input: 'merchant_id' } },
  ),
  holdsTool,
];

const INSTRUCTIONS = `You investigate a charge on a card the operator issued that the cardholder disputes. The operator is the issuer: it can refund the cardholder from its own side, and a person on its disputes team can raise a chargeback with the card scheme. You never file a chargeback yourself.

Process:
- Call get_card_transaction, get_card_status and get_screening_status together. Then call get_card_activity with the merchant_id from get_card_transaction.
- The processor record is the truth about the charge. Card numbers are only ever the last four digits; never write more.
- The claim type in the case says what the cardholder told support: not_recognised, charged_twice, not_received, cancelled_or_returned or amount_differs.
- Never guess. If a lookup fails, say so and lower your confidence. Never mention a hold's reason.

Pick the one outcome that fits:
- refund_duplicate: duplicate_count is 2 or more and the cardholder says they were charged twice. Cite get_card_transaction.
- merchant_already_refunded: merchant_refund_posted is true.
- file_chargeback: the evidence supports the cardholder and the merchant has not refunded, for example a charge after the card was reported lost or stolen, an online charge 3-D Secure did not authenticate on a card the cardholder does not recognise, goods not received, or a cleared amount above the authorised amount. A person decides and files it before dispute_deadline.
- decline_claim: the evidence contradicts the claim, for example a not_recognised charge that 3-D Secure authenticated, at a merchant the cardholder paid before. A person must confirm.
- screening_hold: the cardholder has an active hold. Use only latest_customer_message when talking about it.
- manual_review: the evidence is insufficient or contradicts itself.

Always cite at least two different tool results.`;

export const issuedCardCaseType = {
  key: 'issued-card-dispute',
  name: 'Disputed charge on an issued card',
  instructions: INSTRUCTIONS,
  sla_hours: 72,
  intake: {
    currency: 'NGN',
    fields: [
      { key: 'user_id', label: 'Cardholder', type: 'string', pattern: USER },
      { key: 'card_id', label: 'Card', type: 'string', pattern: ID },
      { key: 'transaction_id', label: 'Card transaction', type: 'string', pattern: ID },
      {
        key: 'claim_type',
        label: 'What the cardholder says',
        type: 'enum',
        enum: [...CLAIM_TYPES],
      },
      { key: 'amount_minor', label: 'Amount disputed', type: 'money_minor' },
      {
        key: 'customer_notes',
        label: 'What the customer said',
        type: 'string',
        free_text: true,
        max_length: 2000,
        required: false,
      },
    ],
    amount_field: 'amount_minor',
    reference_field: 'transaction_id',
  },
  tools: issuedCardTools.map((t) => ({
    name: t.definition.name,
    required: t.definition.name !== 'get_card_activity',
  })),
  outcomes: [
    {
      key: 'refund_duplicate',
      label: 'Refund the duplicate charge',
      auto_eligible: true,
      adverse: false,
    },
    {
      key: 'merchant_already_refunded',
      label: 'The merchant already refunded it',
      auto_eligible: true,
      adverse: false,
    },
    { key: 'file_chargeback', label: 'Prepare a chargeback', auto_eligible: false, adverse: false },
    { key: 'decline_claim', label: 'Decline the claim', auto_eligible: false, adverse: true },
    { key: 'screening_hold', label: 'Held by screening', auto_eligible: false, adverse: true },
    { key: 'manual_review', label: 'Manual review', auto_eligible: false, adverse: false },
  ],
  fallback_outcome: 'manual_review',
  sensitive_when: SENSITIVE,
  actions: [
    {
      key: 'refund_duplicate',
      kind: 'external',
      on_outcome: 'refund_duplicate',
      description: 'Refund the duplicate charge to the cardholder from the issuer side.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        user_id: { from: 'case.user_id' },
        card_id: { from: 'case.card_id' },
        transaction_id: { from: 'case.transaction_id' },
        amount_minor: { from: 'case.amount_minor' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
    },
    {
      key: 'prepare_chargeback',
      kind: 'external',
      on_outcome: 'file_chargeback',
      description:
        'Send the chargeback evidence pack to the disputes team, who file it with the card scheme before the deadline.',
      delivery: { type: 'webhook', endpoint: 'disputes_team' },
      params: {
        card_id: { from: 'case.card_id' },
        transaction_id: { from: 'case.transaction_id' },
        claim_type: { from: 'case.claim_type' },
        amount_minor: { from: 'case.amount_minor' },
        cleared_amount_minor: { from: 'tool.get_card_transaction.data.cleared_amount_cents' },
        merchant_id: { from: 'tool.get_card_transaction.data.merchant_id' },
        mcc: { from: 'tool.get_card_transaction.data.mcc' },
        entry_mode: { from: 'tool.get_card_transaction.data.entry_mode' },
        three_ds: { from: 'tool.get_card_transaction.data.three_ds' },
        card_status: { from: 'tool.get_card_status.data.status' },
        card_last4: { from: 'tool.get_card_transaction.data.card_last4' },
        dispute_deadline: { from: 'tool.get_card_transaction.data.dispute_deadline' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
    },
  ],
  rules: [
    ...SHARED_RULES,
    {
      id: 'duplicate_needs_two_charges',
      description: 'Never refund a duplicate the processor does not show',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'refund_duplicate' },
          { fact: 'tool.get_card_transaction.data.duplicate_count', lt: 2 },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'already_refunded_only_when_posted',
      description: 'Only tell the cardholder it was refunded when the refund is posted',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'merchant_already_refunded' },
          { fact: 'tool.get_card_transaction.data.merchant_refund_posted', neq: true },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'confident_fix',
      when: { fact: 'decision.outcome', in: ['refund_duplicate', 'merchant_already_refunded'] },
      then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
    },
  ],
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};

export const issuedCardPack = {
  key: 'issued-card-dispute',
  name: 'Disputed charges on issued cards',
  description:
    "Four read-only lookups against the issuer processor and the operator's screening, and a case type that refunds duplicates, recognises merchant refunds, and prepares a chargeback evidence pack with its scheme deadline for a person to file.",
  connection: { key: SOURCE, base_url: OPERATOR_BASE_URL },
  tools: issuedCardTools,
  case_type: issuedCardCaseType,
};
