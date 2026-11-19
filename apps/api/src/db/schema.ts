import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import {
  ACCESS_ACTIONS,
  ACTION_STATES,
  AGENT_OUTCOMES,
  AGENT_STEP_KINDS,
  ANALYST_ACTIONS,
  ANCHOR_KINDS,
  ANCHOR_STATUSES,
  CASE_QUEUES,
  CASE_STATES,
  CHANNELS,
  CLASSIFIED_TYPES,
  CONNECTION_AUTH_TYPES,
  CUSTOMER_SEGMENTS,
  DEFINITION_STATUSES,
  DEMO_WORKSPACE_ID,
  DISPUTE_REASON_CODES,
  DISPUTE_STATUSES,
  EXPECTED_DISPOSITIONS,
  INVESTIGATION_STATUSES,
  LEDGER_ENTRY_TYPES,
  LEDGER_KINDS,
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
  WEBHOOK_STATUSES,
  WORKSPACE_STATUSES,
  CURRENCIES,
} from '@trails/shared';

const legacyWorkspaceId = () => text('workspace_id').notNull().default(DEMO_WORKSPACE_ID);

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

export const bankLedgerEntries = sqliteTable(
  'bank_ledger_entries',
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
  (t) => [index('bank_ledger_entries_transaction_idx').on(t.transactionId)],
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
    workspaceId: legacyWorkspaceId(),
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
    index('disputes_workspace_idx').on(t.workspaceId),
    index('disputes_status_created_idx').on(t.status, t.createdAt),
    index('disputes_sla_due_idx').on(t.slaDueAt),
  ],
);

export const investigations = sqliteTable(
  'investigations',
  {
    id: text('id').primaryKey(),
    workspaceId: legacyWorkspaceId(),
    disputeId: text('dispute_id').references(() => disputes.id),
    caseId: text('case_id').references(() => cases.id),
    outcomeKey: text('outcome_key'),
    caseTypeVersionId: text('case_type_version_id'),
    pinnedToolVersionsJson: text('pinned_tool_versions_json'),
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
  (t) => [
    index('investigations_dispute_attempt_idx').on(t.disputeId, t.attempt),
    index('investigations_case_attempt_idx').on(t.caseId, t.attempt),
  ],
);

export const agentSteps = sqliteTable(
  'agent_steps',
  {
    id: text('id').primaryKey(),
    workspaceId: legacyWorkspaceId(),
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
  workspaceId: legacyWorkspaceId(),
  disputeId: text('dispute_id')
    .notNull()
    .references(() => disputes.id),
  actorEmail: text('actor_email').notNull(),
  action: text('action', { enum: ANALYST_ACTIONS }).notNull(),
  overrideAction: text('override_action', { enum: RESOLUTION_ACTIONS }),
  reason: text('reason'),
  createdAt: integer('created_at').notNull(),
});

export const config = sqliteTable(
  'config',
  {
    workspaceId: legacyWorkspaceId(),
    key: text('key').notNull(),
    valueJson: text('value_json').notNull(),
    updatedAt: integer('updated_at').notNull(),
    updatedBy: text('updated_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
);

export const demoCases = sqliteTable('demo_cases', {
  id: text('id').primaryKey(),
  workspaceId: legacyWorkspaceId(),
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
    workspaceId: legacyWorkspaceId(),
    staffId: text('staff_id').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    role: text('role', { enum: STAFF_ROLES }).notNull(),
    status: text('status', { enum: STAFF_STATUSES }).notNull(),
    invitedBy: text('invited_by'),
    passwordHash: text('password_hash'),
    mustChangePassword: integer('must_change_password', { mode: 'boolean' })
      .notNull()
      .default(false),
    mfaResetAt: integer('mfa_reset_at'),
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
    workspaceId: legacyWorkspaceId(),
    actorEmail: text('actor_email').notNull(),
    action: text('action', { enum: ACCESS_ACTIONS }).notNull(),
    targetEmail: text('target_email').notNull(),
    detail: text('detail'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('access_events_created_idx').on(t.createdAt)],
);

export const workspaces = sqliteTable(
  'workspaces',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    plan: text('plan').notNull().default('pilot'),
    region: text('region').notNull().default('ng'),
    status: text('status', { enum: WORKSPACE_STATUSES }).notNull().default('active'),
    autoResolveEnabled: integer('auto_resolve_enabled', { mode: 'boolean' })
      .notNull()
      .default(false),
    autoExecuteEnabled: integer('auto_execute_enabled', { mode: 'boolean' })
      .notNull()
      .default(false),
    shadowMode: integer('shadow_mode', { mode: 'boolean' }).notNull().default(true),
    killSwitch: integer('kill_switch', { mode: 'boolean' }).notNull().default(false),
    dailyAmountCapMinor: integer('daily_amount_cap_minor'),
    dailyActionLimit: integer('daily_action_limit'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('workspaces_slug_uniq').on(t.slug)],
);

export const apiKeys = sqliteTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    name: text('name').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
    revokedAt: integer('revoked_at'),
  },
  (t) => [
    uniqueIndex('api_keys_hash_uniq').on(t.keyHash),
    index('api_keys_workspace_idx').on(t.workspaceId),
  ],
);

export const intakeEndpoints = sqliteTable(
  'intake_endpoints',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    name: text('name').notNull(),
    caseTypeKey: text('case_type_key').notNull(),
    mappingJson: text('mapping_json').notNull(),
    routesJson: text('routes_json'),
    idempotencyPath: text('idempotency_path'),
    eventFilterJson: text('event_filter_json'),
    secretCiphertext: text('secret_ciphertext').notNull(),
    secretIv: text('secret_iv').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('intake_endpoints_workspace_name_uniq').on(t.workspaceId, t.name)],
);

export const connections = sqliteTable(
  'connections',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    name: text('name').notNull(),
    baseUrl: text('base_url').notNull(),
    allowedHostsJson: text('allowed_hosts_json').notNull(),
    authType: text('auth_type', { enum: CONNECTION_AUTH_TYPES }).notNull().default('none'),
    authHeaderName: text('auth_header_name'),
    testPath: text('test_path'),
    secretCiphertext: text('secret_ciphertext'),
    secretIv: text('secret_iv'),
    secretUpdatedAt: integer('secret_updated_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('connections_workspace_name_uniq').on(t.workspaceId, t.name)],
);

export const tools = sqliteTable(
  'tools',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    name: text('name').notNull(),
    currentVersionId: text('current_version_id'),
    status: text('status', { enum: DEFINITION_STATUSES }).notNull().default('active'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('tools_workspace_name_uniq').on(t.workspaceId, t.name)],
);

export const toolVersions = sqliteTable(
  'tool_versions',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    toolId: text('tool_id')
      .notNull()
      .references(() => tools.id),
    version: integer('version').notNull(),
    definitionJson: text('definition_json').notNull(),
    definitionHash: text('definition_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('tool_versions_tool_version_uniq').on(t.toolId, t.version)],
);

export const toolHealth = sqliteTable('tool_health', {
  toolId: text('tool_id')
    .primaryKey()
    .references(() => tools.id),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id),
  state: text('state', { enum: ['unknown', 'green', 'amber', 'red'] })
    .notNull()
    .default('unknown'),
  latencyMs: integer('latency_ms'),
  lastCheckedAt: integer('last_checked_at'),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  consecutivePasses: integer('consecutive_passes').notNull().default(0),
  drift: integer('drift', { mode: 'boolean' }).notNull().default(false),
  driftDetail: text('drift_detail'),
  updatedAt: integer('updated_at').notNull(),
});

export const toolChecks = sqliteTable(
  'tool_checks',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    toolId: text('tool_id')
      .notNull()
      .references(() => tools.id),
    toolVersionId: text('tool_version_id').notNull(),
    checkedAt: integer('checked_at').notNull(),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    latencyMs: integer('latency_ms'),
    drift: integer('drift', { mode: 'boolean' }).notNull().default(false),
    error: text('error'),
    source: text('source', { enum: ['probe', 'investigation'] }).notNull(),
  },
  (t) => [index('tool_checks_tool_checked_idx').on(t.toolId, t.checkedAt)],
);

export const caseTypes = sqliteTable(
  'case_types',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    key: text('key').notNull(),
    name: text('name').notNull(),
    currentVersionId: text('current_version_id'),
    status: text('status', { enum: DEFINITION_STATUSES }).notNull().default('active'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('case_types_workspace_key_uniq').on(t.workspaceId, t.key)],
);

export const caseTypeVersions = sqliteTable(
  'case_type_versions',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    caseTypeId: text('case_type_id')
      .notNull()
      .references(() => caseTypes.id),
    version: integer('version').notNull(),
    definitionJson: text('definition_json').notNull(),
    definitionHash: text('definition_hash').notNull(),
    publishedBy: text('published_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('case_type_versions_type_version_uniq').on(t.caseTypeId, t.version)],
);

export const cases = sqliteTable(
  'cases',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    caseTypeId: text('case_type_id')
      .notNull()
      .references(() => caseTypes.id),
    caseTypeVersionId: text('case_type_version_id')
      .notNull()
      .references(() => caseTypeVersions.id),
    externalRef: text('external_ref'),
    idempotencyKey: text('idempotency_key'),
    intakeJson: text('intake_json').notNull(),
    amountMinor: integer('amount_minor'),
    currency: text('currency', { enum: CURRENCIES }).notNull().default('NGN'),
    state: text('state', { enum: CASE_STATES }).notNull().default('queued'),
    sensitive: integer('sensitive', { mode: 'boolean' }).notNull().default(false),
    queue: text('queue', { enum: CASE_QUEUES }),
    resolvedBy: text('resolved_by', { enum: RESOLVERS }),
    resolvedAt: integer('resolved_at'),
    dueAt: integer('due_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('cases_workspace_idempotency_uniq').on(t.workspaceId, t.idempotencyKey),
    index('cases_workspace_state_created_idx').on(t.workspaceId, t.state, t.createdAt),
    index('cases_workspace_due_idx').on(t.workspaceId, t.dueAt),
  ],
);

export const ledgerEntries = sqliteTable(
  'ledger_entries',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    caseId: text('case_id').references(() => cases.id),
    investigationId: text('investigation_id').references(() => investigations.id),
    seq: integer('seq'),
    wsSeq: integer('ws_seq').notNull(),
    kind: text('kind', { enum: LEDGER_KINDS }).notNull(),
    tool: text('tool'),
    toolVersionId: text('tool_version_id').references(() => toolVersions.id),
    inputJson: text('input_json').notNull().default('{}'),
    outputJson: text('output_json').notNull().default('{}'),
    inputHash: text('input_hash').notNull(),
    outputHash: text('output_hash').notNull(),
    payloadHash: text('payload_hash').notNull(),
    prevHash: text('prev_hash').notNull(),
    wsPrevHash: text('ws_prev_hash').notNull(),
    hash: text('hash').notNull(),
    encodingVersion: integer('encoding_version').notNull().default(1),
    latencyMs: integer('latency_ms').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ledger_entries_workspace_seq_uniq').on(t.workspaceId, t.wsSeq),
    uniqueIndex('ledger_entries_case_seq_uniq').on(t.caseId, t.seq),
    index('ledger_entries_investigation_idx').on(t.investigationId),
  ],
);

export const ledgerBlocks = sqliteTable(
  'ledger_blocks',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    blockNo: integer('block_no').notNull(),
    prevBlockHash: text('prev_block_hash').notNull(),
    firstWsSeq: integer('first_ws_seq').notNull(),
    lastWsSeq: integer('last_ws_seq').notNull(),
    entryCount: integer('entry_count').notNull(),
    merkleRoot: text('merkle_root').notNull(),
    encodingVersion: integer('encoding_version').notNull().default(1),
    sealedAt: integer('sealed_at').notNull(),
    hash: text('hash').notNull(),
    signature: text('signature').notNull(),
    signingKeyId: text('signing_key_id').notNull(),
    signingAlgorithm: text('signing_algorithm').notNull(),
  },
  (t) => [
    uniqueIndex('ledger_blocks_workspace_no_uniq').on(t.workspaceId, t.blockNo),
    uniqueIndex('ledger_blocks_workspace_first_seq_uniq').on(t.workspaceId, t.firstWsSeq),
  ],
);

export const ledgerAnchors = sqliteTable(
  'ledger_anchors',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    blockId: text('block_id')
      .notNull()
      .references(() => ledgerBlocks.id),
    kind: text('kind', { enum: ANCHOR_KINDS }).notNull(),
    status: text('status', { enum: ANCHOR_STATUSES }).notNull(),
    attempt: integer('attempt').notNull().default(1),
    reference: text('reference'),
    headHash: text('head_hash').notNull(),
    detail: text('detail'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('ledger_anchors_block_idx').on(t.blockId)],
);

export const actions = sqliteTable(
  'actions',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id),
    investigationId: text('investigation_id').references(() => investigations.id),
    actionKey: text('action_key').notNull(),
    outcome: text('outcome').notNull(),
    paramsJson: text('params_json').notNull(),
    payloadHash: text('payload_hash').notNull(),
    amountMinor: integer('amount_minor'),
    requiresApproval: integer('requires_approval', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('actions_case_key_uniq').on(t.caseId, t.actionKey),
    index('actions_workspace_created_idx').on(t.workspaceId, t.createdAt),
  ],
);

export const actionEvents = sqliteTable(
  'action_events',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    actionId: text('action_id')
      .notNull()
      .references(() => actions.id),
    seq: integer('seq').notNull(),
    state: text('state', { enum: ACTION_STATES }).notNull(),
    actor: text('actor').notNull(),
    reason: text('reason'),
    payloadHash: text('payload_hash').notNull(),
    ledgerEntryId: text('ledger_entry_id').references(() => ledgerEntries.id),
    detailJson: text('detail_json'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('action_events_action_seq_uniq').on(t.actionId, t.seq)],
);

export const webhookEndpoints = sqliteTable(
  'webhook_endpoints',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    name: text('name').notNull(),
    url: text('url').notNull(),
    eventsJson: text('events_json').notNull(),
    secretCiphertext: text('secret_ciphertext').notNull(),
    secretIv: text('secret_iv').notNull(),
    status: text('status', { enum: WEBHOOK_STATUSES }).notNull().default('active'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('webhook_endpoints_workspace_name_uniq').on(t.workspaceId, t.name)],
);

export const breakGlassGrants = sqliteTable(
  'break_glass_grants',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    operatorEmail: text('operator_email').notNull(),
    caseIdsJson: text('case_ids_json').notNull(),
    reason: text('reason').notNull(),
    requestedBy: text('requested_by').notNull(),
    confirmedBy: text('confirmed_by'),
    startsAt: integer('starts_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('break_glass_workspace_expires_idx').on(t.workspaceId, t.expiresAt)],
);

export const platformCounters = sqliteTable(
  'platform_counters',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    metric: text('metric').notNull(),
    period: text('period').notNull(),
    value: integer('value').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.metric, t.period] })],
);

export const safetyProposals = sqliteTable(
  'safety_proposals',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    switchName: text('switch_name').notNull(),
    value: integer('value', { mode: 'boolean' }).notNull(),
    reason: text('reason').notNull(),
    status: text('status', { enum: ['pending', 'confirmed', 'cancelled'] })
      .notNull()
      .default('pending'),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: integer('proposed_at').notNull(),
    resolvedBy: text('resolved_by'),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [index('safety_proposals_workspace_status_idx').on(t.workspaceId, t.status)],
);

export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    endpointId: text('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    payloadJson: text('payload_json').notNull(),
    status: text('status', { enum: ['pending', 'delivered', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deliveredAt: integer('delivered_at'),
  },
  (t) => [
    index('webhook_deliveries_endpoint_created_idx').on(t.endpointId, t.createdAt),
    index('webhook_deliveries_workspace_status_idx').on(t.workspaceId, t.status),
  ],
);

export const platformOperators = sqliteTable(
  'platform_operators',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    status: text('status', { enum: ['active', 'disabled'] })
      .notNull()
      .default('active'),
    passwordHash: text('password_hash'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('platform_operators_email_uniq').on(t.email)],
);

export const tenantInvites = sqliteTable(
  'tenant_invites',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => workspaces.id),
    staffRowId: text('staff_row_id').notNull(),
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('tenant_invites_tenant_idx').on(t.tenantId)],
);

export const mfaFactors = sqliteTable('mfa_factors', {
  accountEmail: text('account_email').primaryKey(),
  sealed: text('sealed').notNull(),
  enabledAt: integer('enabled_at'),
  lastStep: integer('last_step').notNull().default(0),
  recoveryHashes: text('recovery_hashes').notNull().default('[]'),
  createdAt: integer('created_at').notNull(),
});
