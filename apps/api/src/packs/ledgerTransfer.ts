import {
  bound,
  field,
  holdsTool,
  ledgerTool,
  OPERATOR_BASE_URL,
  SENSITIVE,
  SHARED_RULES,
  SOURCE,
  tool,
  USER,
} from './operator';

const HANDLE = '@?[A-Za-z0-9._-]{3,40}';

export const ledgerTransferTools = [
  tool(
    'get_transfer',
    "The operator's record of a transfer between two of its own customers: its status (pending, completed, failed), how many minutes old it is, the handle or account the sender entered, who that resolved to, whether the recipient was credited, how many debits the sender's ledger posted for it, and whether a failed transfer was reversed. On one ledger the money cannot be lost in transit: it is either still with the sender, with the recipient, or held. This record says which.",
    '/v1/transfers/{transfer_id}',
    { transfer_id: bound('transfer_id') },
    [
      field('data.status', 'Where the transfer is', {
        enum: ['pending', 'completed', 'failed'],
        timeline: { order: 1, label: 'Sent by the customer' },
      }),
      field('data.age_minutes', 'Minutes since the customer sent it', { kind: 'number' }),
      field('data.to_handle', 'Handle or account the sender entered'),
      field('data.to_name', 'Name the handle resolved to', { mask: 'name' }),
      field('data.amount_cents', 'Amount sent, in cents', { kind: 'money_minor' }),
      field('data.debit_count', 'Debits the ledger posted for this transfer', {
        kind: 'number',
        timeline: { order: 2, label: 'Debited from the sender' },
      }),
      field('data.recipient_credited', 'Whether the recipient was credited', {
        kind: 'boolean',
        timeline: { order: 3, label: 'Credited to the recipient' },
      }),
      field('data.reversed', 'Whether a failed transfer was returned to the sender', {
        kind: 'boolean',
      }),
    ],
    { data: { status: 'completed', debit_count: 1, recipient_credited: true } },
    { user_id: { from: 'case.user_id' } },
  ),
  tool(
    'get_recipient',
    "Who owns the handle or account the customer says they meant to pay. found false means no customer has it. Compare with get_transfer's to_handle and to_name: if the customer meant someone else, the money went to the person whose handle they typed.",
    '/v1/recipients/{handle}',
    { handle: bound('intended_handle') },
    [
      field('data.found', 'Whether a customer owns this handle', { kind: 'boolean' }),
      field('data.name', 'Name on the handle', { mask: 'name' }),
    ],
    { data: { found: true } },
  ),
  ledgerTool,
  holdsTool,
];

const INSTRUCTIONS = `You investigate a transfer between two customers of the same operator that the sender says went wrong: charged twice, sent to the wrong person, stuck as pending, or failed without the money coming back.

Process:
- Call get_transfer and get_screening_status together. Then call get_recipient and get_wallet_ledger (window 72 or more) together.
- get_transfer is the truth about the transfer. The sender's ledger shows each debit and any reversal. get_recipient says who owns the handle the customer meant.
- Never guess. If a lookup fails, say so and lower your confidence. Never mention a hold's reason.

Pick the one outcome that fits:
- refund_duplicate: debit_count is more than 1 for one transfer. Cite get_transfer and get_wallet_ledger.
- credit_recipient: status completed, recipient_credited false.
- reverse_failed_transfer: status failed and reversed false, and the ledger shows no reversal.
- already_reversed: status failed and reversed true, or the ledger shows the reversal.
- wait_pending: status pending and age_minutes under 30.
- stuck_pending: status pending and age_minutes 30 or more. A person pushes it through.
- wrong_recipient: completed and credited, but to_handle is not the handle the customer meant. The money is with another customer; a person handles recovery. Never promise it back.
- screening_hold: the customer has an active hold. Use only latest_customer_message when talking about it.
- manual_review: the evidence is insufficient or contradicts itself.

When you choose refund_duplicate, credit_recipient or reverse_failed_transfer, cite at least two different tool results.`;

export const ledgerTransferCaseType = {
  key: 'ledger-transfer',
  name: 'Transfer between customers went wrong',
  instructions: INSTRUCTIONS,
  sla_hours: 24,
  intake: {
    currency: 'NGN',
    fields: [
      { key: 'user_id', label: 'Sender', type: 'string', pattern: USER },
      { key: 'transfer_id', label: 'Transfer', type: 'string', pattern: '[A-Za-z0-9_-]{3,40}' },
      { key: 'intended_handle', label: 'Who they meant to pay', type: 'string', pattern: HANDLE },
      { key: 'amount_minor', label: 'Amount', type: 'money_minor' },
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
    reference_field: 'transfer_id',
  },
  tools: ledgerTransferTools.map((t) => ({
    name: t.definition.name,
    required: t.definition.name === 'get_transfer' || t.definition.name === 'get_screening_status',
  })),
  outcomes: [
    {
      key: 'refund_duplicate',
      label: 'Refund the duplicate debit',
      auto_eligible: true,
      adverse: false,
    },
    { key: 'credit_recipient', label: 'Credit the recipient', auto_eligible: true, adverse: false },
    {
      key: 'reverse_failed_transfer',
      label: 'Return the failed transfer',
      auto_eligible: true,
      adverse: false,
    },
    { key: 'already_reversed', label: 'Already returned', auto_eligible: true, adverse: false },
    { key: 'wait_pending', label: 'Still processing', auto_eligible: true, adverse: false },
    { key: 'stuck_pending', label: 'Stuck as pending', auto_eligible: false, adverse: false },
    {
      key: 'wrong_recipient',
      label: 'Sent to the wrong person',
      auto_eligible: false,
      adverse: true,
    },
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
      description: 'Return the extra debit to the sender.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        user_id: { from: 'case.user_id' },
        transfer_id: { from: 'case.transfer_id' },
        amount_minor: { from: 'case.amount_minor' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
    },
    {
      key: 'credit_recipient',
      kind: 'external',
      on_outcome: 'credit_recipient',
      description: 'Post the missing credit to the recipient.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        transfer_id: { from: 'case.transfer_id' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
      confirm_with: {
        tool: 'get_transfer',
        expect: { path: 'data.recipient_credited', eq: true },
      },
    },
    {
      key: 'reverse_failed_transfer',
      kind: 'external',
      on_outcome: 'reverse_failed_transfer',
      description: 'Return the failed transfer to the sender.',
      delivery: { type: 'webhook', endpoint: 'core_banking' },
      params: {
        user_id: { from: 'case.user_id' },
        transfer_id: { from: 'case.transfer_id' },
        amount_minor: { from: 'case.amount_minor' },
        reference: { from: 'action.id' },
      },
      requires_approval: true,
      confirm_with: { tool: 'get_transfer', expect: { path: 'data.reversed', eq: true } },
    },
  ],
  rules: [
    ...SHARED_RULES,
    {
      id: 'duplicate_needs_two_debits',
      description: 'Never refund a duplicate the ledger does not show',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'refund_duplicate' },
          { fact: 'tool.get_transfer.data.debit_count', lt: 2 },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'credit_only_when_missing',
      description: 'Never credit a recipient twice',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'credit_recipient' },
          {
            any: [
              { fact: 'tool.get_transfer.data.status', neq: 'completed' },
              { fact: 'tool.get_transfer.data.recipient_credited', eq: true },
            ],
          },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'reverse_only_when_failed',
      description: 'Never return a transfer that did not fail or was already returned',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'reverse_failed_transfer' },
          {
            any: [
              { fact: 'tool.get_transfer.data.status', neq: 'failed' },
              { fact: 'tool.get_transfer.data.reversed', eq: true },
            ],
          },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    {
      id: 'confident_fix',
      when: {
        fact: 'decision.outcome',
        in: [
          'refund_duplicate',
          'credit_recipient',
          'reverse_failed_transfer',
          'already_reversed',
          'wait_pending',
        ],
      },
      then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
    },
  ],
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};

export const ledgerTransferPack = {
  key: 'ledger-transfer',
  name: 'Transfers between customers',
  description:
    "Four read-only lookups against the operator's own ledger, and a case type for duplicate debits, recipients not credited, failed transfers not returned, pending transfers and wrong recipients.",
  connection: { key: SOURCE, base_url: OPERATOR_BASE_URL },
  tools: ledgerTransferTools,
  case_type: ledgerTransferCaseType,
};
