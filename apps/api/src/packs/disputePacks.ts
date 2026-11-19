import { DEMO_BANK_BASE_URL } from '../demoBank/app';
import { failedWithdrawalCaseType, failedWithdrawalTools } from './failedWithdrawal';

const SOURCE = 'demo-bank';

const pick = (...names: string[]) =>
  names.map((name) => {
    const found = failedWithdrawalTools.find((t) => t.definition.name === name);
    if (!found) throw new Error(`Unknown demo bank tool ${name}`);
    return found;
  });

const sharedRules = (autoOutcomes: string[], reviewOutcomes: string[]) => [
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
    when: { fact: 'decision.outcome', in: reviewOutcomes },
    then: { disposition: 'needs_review', reason: 'agent_escalated' },
  },
  {
    id: 'confident_fix',
    when: { fact: 'decision.outcome', in: autoOutcomes },
    then: { disposition: 'auto_resolve', reason: 'all_conditions_met' },
  },
];

const intake = {
  fields: failedWithdrawalCaseType.intake.fields,
  amount_field: 'amount_minor',
  reference_field: 'transaction_id',
};

export const paymentNotCreditedTools = pick(
  'get_transaction',
  'get_ledger_entries',
  'get_settlement_status',
  'get_customer_history',
  'find_related_transactions',
);

const PAYMENT_NOT_CREDITED_INSTRUCTIONS = `You investigate a transfer that the customer says never reached the recipient.

Process:
- Always start with get_transaction. Then request the ledger entries and the settlement status together. Use customer history and related transactions only when the first lookups do not settle it.
- Never guess. If a tool fails or returns nothing, say so and lower your confidence.

Pick the one outcome that fits the evidence:
- reverse_debit: a debit entry exists, there is no credit or reversal, and the settlement failed.
- wait_for_settlement: the settlement is still pending and the transaction is recent, so the money may still arrive.
- ask_receiving_bank: the debit exists but the settlement record cannot say whether the receiving bank credited the beneficiary, for example a timeout or an unknown status. A person asks the receiving bank. When the case lists an answer from the receiving bank, use it: confirmed_not_credited supports reverse_debit, confirmed_credited supports reject_credit_confirmed, and no_response means manual_review.
- reject_credit_confirmed: the settlement succeeded and a credit entry exists, so the recipient was credited.
- manual_review: the evidence is insufficient or contradicts itself.

When you choose reverse_debit, cite at least two different tool results, for example the ledger entries and the settlement status.`;

export const paymentNotCreditedCaseType = {
  key: 'payment-not-credited',
  name: 'Payment not credited',
  instructions: PAYMENT_NOT_CREDITED_INSTRUCTIONS,
  sla_hours: 48,
  intake,
  tools: paymentNotCreditedTools.map((t) => ({ name: t.definition.name })),
  outcomes: [
    { key: 'reverse_debit', label: 'Reverse the debit', auto_eligible: true, adverse: false },
    {
      key: 'wait_for_settlement',
      label: 'Wait for settlement',
      auto_eligible: false,
      adverse: false,
    },
    {
      key: 'reject_credit_confirmed',
      label: 'Reject: recipient was credited',
      auto_eligible: false,
      adverse: true,
    },
    {
      key: 'ask_receiving_bank',
      label: 'Ask the receiving bank',
      auto_eligible: false,
      adverse: false,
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
      key: 'ask_receiving_bank',
      kind: 'internal',
      operation: 'inquiry',
      on_outcome: 'ask_receiving_bank',
      description: 'Ask the receiving bank whether the beneficiary was credited.',
      requires_approval: true,
      inquiry: {
        party: 'the receiving bank',
        question:
          'Please confirm whether this transfer was credited to the beneficiary account, and if so when.',
        params: {
          transaction_id: { from: 'case.transaction_id' },
          amount_minor: { from: 'case.amount_minor' },
          settlement_status: { from: 'tool.get_settlement_status.status' },
        },
        answers: ['confirmed_credited', 'confirmed_not_credited', 'no_response'],
        follow_up_hours: 24,
      },
    },
  ],
  rules: [
    {
      id: 'bank_says_credited',
      description: 'Never reverse when the receiving bank confirmed the credit',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'reverse_debit' },
          { fact: 'inquiry.ask_receiving_bank.result', eq: 'confirmed_credited' },
        ],
      },
      then: { disposition: 'needs_review', reason: 'agent_escalated' },
    },
    ...sharedRules(
      ['reverse_debit'],
      ['wait_for_settlement', 'reject_credit_confirmed', 'ask_receiving_bank', 'manual_review'],
    ),
  ],
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};

export const paymentNotCreditedPack = {
  key: 'payment-not-credited',
  name: 'Payment not credited',
  description:
    'Five lookups against a bank API and one case type that decides whether to reverse a transfer, wait for settlement, or review.',
  connection: { key: SOURCE, base_url: DEMO_BANK_BASE_URL },
  tools: paymentNotCreditedTools,
  case_type: paymentNotCreditedCaseType,
};

export const chargebackResponseTools = pick(
  'get_transaction',
  'get_merchant_info',
  'get_customer_profile',
  'get_customer_history',
  'get_device_and_location',
  'get_ledger_entries',
);

const CHARGEBACK_INSTRUCTIONS = `You prepare the bank's response to a card chargeback raised by a customer.

Process:
- Always start with get_transaction. Then request merchant info, device and location, customer profile, customer history and ledger entries together.
- Never guess. If a tool fails or returns nothing, say so and lower your confidence.

Pick the one outcome that fits the evidence:
- accept_chargeback: the customer has no earlier purchases from the merchant and the merchant is flagged or has a high dispute rate, or the device and location do not fit the customer, and the charge was settled.
- contest_chargeback: trusted device, home city, earlier purchases from the same merchant and a typical amount. The charge looks legitimate and should be contested with the evidence.
- escalate_fraud: two or more signals of fraud, such as an untrusted or new device, city mismatch, foreign IP country or an amount far above the customer's typical amount. Set fraud_suspected to true.
- manual_review: the evidence is insufficient or contradicts itself.

When you choose accept_chargeback or contest_chargeback, cite at least two different tool results that support it.`;

export const chargebackResponseCaseType = {
  key: 'chargeback-response',
  name: 'Chargeback response',
  instructions: CHARGEBACK_INSTRUCTIONS,
  sla_hours: 120,
  intake,
  tools: chargebackResponseTools.map((t) => ({ name: t.definition.name })),
  outcomes: [
    {
      key: 'accept_chargeback',
      label: 'Accept the chargeback',
      auto_eligible: true,
      adverse: false,
    },
    {
      key: 'contest_chargeback',
      label: 'Contest the chargeback',
      auto_eligible: false,
      adverse: true,
    },
    {
      key: 'escalate_fraud',
      label: 'Escalate: suspected fraud',
      auto_eligible: false,
      adverse: false,
    },
    { key: 'manual_review', label: 'Manual review', auto_eligible: false, adverse: false },
  ],
  fallback_outcome: 'manual_review',
  actions: [],
  rules: sharedRules(
    ['accept_chargeback'],
    ['contest_chargeback', 'escalate_fraud', 'manual_review'],
  ),
  default: { disposition: 'needs_review', reason: 'type_not_auto_eligible' },
};

export const chargebackResponsePack = {
  key: 'chargeback-response',
  name: 'Chargeback response',
  description:
    'Six lookups against a bank API and one case type that decides whether to accept or contest a card chargeback, or escalate.',
  connection: { key: SOURCE, base_url: DEMO_BANK_BASE_URL },
  tools: chargebackResponseTools,
  case_type: chargebackResponseCaseType,
};
