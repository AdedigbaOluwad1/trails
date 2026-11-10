import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import {
  ACCESS_ACTIONS,
  AGENT_OUTCOMES,
  AGENT_STEP_KINDS,
  ANALYST_ACTIONS,
  CHANNELS,
  CLASSIFIED_TYPES,
  CUSTOMER_SEGMENTS,
  DISPUTE_REASON_CODES,
  DISPUTE_STATUSES,
  EXPECTED_DISPOSITIONS,
  INVESTIGATION_STATUSES,
  LEDGER_ENTRY_TYPES,
  POLICY_DISPOSITIONS,
  RECOMMENDED_ACTIONS,
  RESOLUTION_ACTIONS,
  RESOLVERS,
  RISK_LEVELS,
  SETTLEMENT_STATUSES,
  STAFF_ROLES,
  STAFF_STATUSES,
  TRANSACTION_STATUSES,
  TRANSACTION_TYPES,
} from '@trails/shared';

export const customers = sqliteTable('customers', {
  id: text('id').primaryKey(),
  fullName: text('full_name').notNull(),
  phoneMasked: text('phone_masked').notNull(),
  segment: text('segment', { enum: CUSTOMER_SEGMENTS }).notNull(),
  accountAgeDays: integer('account_age_days').notNull(),
  riskProfile: text('risk_profile', { enum: RISK_LEVELS }).notNull(),
  homeCity: text('home_city').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const merchants = sqliteTable('merchants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  country: text('country').notNull(),
  disputeRateBps: integer('dispute_rate_bps').notNull().default(0),
  flagged: integer('flagged', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
});

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  customerId: text('customer_id')
    .notNull()
    .references(() => customers.id),
  fingerprint: text('fingerprint').notNull(),
  label: text('label').notNull(),
  trusted: integer('trusted', { mode: 'boolean' }).notNull().default(false),
  firstSeenAt: integer('first_seen_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  lastCity: text('last_city').notNull(),
});

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    reference: text('reference').notNull().unique(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    merchantId: text('merchant_id').references(() => merchants.id),
    counterpartyName: text('counterparty_name'),
    counterpartyBank: text('counterparty_bank'),
    type: text('type', { enum: TRANSACTION_TYPES }).notNull(),
    channel: text('channel', { enum: CHANNELS }).notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull().default('NGN'),
    status: text('status', { enum: TRANSACTION_STATUSES }).notNull(),
    deviceId: text('device_id').references(() => devices.id),
    city: text('city').notNull(),
    ipCountry: text('ip_country').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('transactions_customer_created_idx').on(t.customerId, t.createdAt),
    index('transactions_merchant_amount_created_idx').on(t.merchantId, t.amountMinor, t.createdAt),
  ],
);

export const ledgerEntries = sqliteTable(
  'ledger_entries',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    entryType: text('entry_type', { enum: LEDGER_ENTRY_TYPES }).notNull(),
    accountRef: text('account_ref').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    memo: text('memo').notNull().default(''),
    postedAt: integer('posted_at').notNull(),
  },
  (t) => [index('ledger_entries_transaction_idx').on(t.transactionId)],
);

export const settlements = sqliteTable(
  'settlements',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    status: text('status', { enum: SETTLEMENT_STATUSES }).notNull(),
    failureReason: text('failure_reason'),
    settledAt: integer('settled_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('settlements_transaction_uniq').on(t.transactionId)],
);

export const disputes = sqliteTable(
  'disputes',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    reasonCode: text('reason_code', { enum: DISPUTE_REASON_CODES }).notNull(),
    customerNotes: text('customer_notes'),
    amountMinor: integer('amount_minor').notNull(),
    classifiedType: text('classified_type', { enum: CLASSIFIED_TYPES }),
    status: text('status', { enum: DISPUTE_STATUSES }).notNull().default('queued'),
    resolutionAction: text('resolution_action', { enum: RESOLUTION_ACTIONS }),
    resolvedBy: text('resolved_by', { enum: RESOLVERS }),
    resolvedAt: integer('resolved_at'),
    slaDueAt: integer('sla_due_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('disputes_status_created_idx').on(t.status, t.createdAt),
    index('disputes_sla_due_idx').on(t.slaDueAt),
  ],
);

export const investigations = sqliteTable(
  'investigations',
  {
    id: text('id').primaryKey(),
    disputeId: text('dispute_id')
      .notNull()
      .references(() => disputes.id),
    attempt: integer('attempt').notNull().default(1),
    status: text('status', { enum: INVESTIGATION_STATUSES }).notNull().default('running'),
    profile: text('profile').notNull(),
    model: text('model').notNull(),
    outcome: text('outcome', { enum: AGENT_OUTCOMES }),
    confidence: real('confidence'),
    riskLevel: text('risk_level', { enum: RISK_LEVELS }),
    fraudSuspected: integer('fraud_suspected', { mode: 'boolean' }).notNull().default(false),
    recommendedAction: text('recommended_action', { enum: RECOMMENDED_ACTIONS }),
    reasoning: text('reasoning'),
    evidenceJson: text('evidence_json'),
    customerMessage: text('customer_message'),
    policyDisposition: text('policy_disposition', { enum: POLICY_DISPOSITIONS }),
    policyReasonsJson: text('policy_reasons_json'),
    evidenceValid: integer('evidence_valid', { mode: 'boolean' }).notNull().default(false),
    stepsCount: integer('steps_count').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    error: text('error'),
    startedAt: integer('started_at').notNull(),
    finishedAt: integer('finished_at'),
  },
  (t) => [index('investigations_dispute_attempt_idx').on(t.disputeId, t.attempt)],
);

export const agentSteps = sqliteTable(
  'agent_steps',
  {
    id: text('id').primaryKey(),
    investigationId: text('investigation_id')
      .notNull()
      .references(() => investigations.id),
    seq: integer('seq').notNull(),
    kind: text('kind', { enum: AGENT_STEP_KINDS }).notNull(),
    toolName: text('tool_name'),
    inputJson: text('input_json').notNull(),
    outputJson: text('output_json').notNull(),
    latencyMs: integer('latency_ms').notNull().default(0),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('agent_steps_investigation_seq_uniq').on(t.investigationId, t.seq)],
);

export const analystActions = sqliteTable('analyst_actions', {
  id: text('id').primaryKey(),
  disputeId: text('dispute_id')
    .notNull()
    .references(() => disputes.id),
  actorEmail: text('actor_email').notNull(),
  action: text('action', { enum: ANALYST_ACTIONS }).notNull(),
  overrideAction: text('override_action', { enum: RESOLUTION_ACTIONS }),
  reason: text('reason'),
  createdAt: integer('created_at').notNull(),
});

export const config = sqliteTable('config', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
  updatedBy: text('updated_by').notNull(),
});

export const demoCases = sqliteTable('demo_cases', {
  id: text('id').primaryKey(),
  transactionId: text('transaction_id')
    .notNull()
    .references(() => transactions.id),
  reasonCode: text('reason_code', { enum: DISPUTE_REASON_CODES }).notNull(),
  customerNotes: text('customer_notes'),
  expectedClassifiedType: text('expected_classified_type', { enum: CLASSIFIED_TYPES }).notNull(),
  expectedDisposition: text('expected_disposition', { enum: EXPECTED_DISPOSITIONS }).notNull(),
  consumedDisputeId: text('consumed_dispute_id').references(() => disputes.id),
});

export const staff = sqliteTable(
  'staff',
  {
    id: text('id').primaryKey(),
    staffId: text('staff_id').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    role: text('role', { enum: STAFF_ROLES }).notNull(),
    status: text('status', { enum: STAFF_STATUSES }).notNull(),
    invitedBy: text('invited_by'),
    createdAt: integer('created_at').notNull(),
    lastSignInAt: integer('last_sign_in_at'),
  },
  (t) => [
    uniqueIndex('staff_email_uniq').on(t.email),
    uniqueIndex('staff_staff_id_uniq').on(t.staffId),
  ],
);

export const accessEvents = sqliteTable(
  'access_events',
  {
    id: text('id').primaryKey(),
    actorEmail: text('actor_email').notNull(),
    action: text('action', { enum: ACCESS_ACTIONS }).notNull(),
    targetEmail: text('target_email').notNull(),
    detail: text('detail'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('access_events_created_idx').on(t.createdAt)],
);
