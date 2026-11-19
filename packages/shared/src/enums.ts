export const CUSTOMER_SEGMENTS = ['retail', 'sme'] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const TRANSACTION_TYPES = ['card_payment', 'transfer', 'pos', 'web'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const CHANNELS = ['mobile', 'web', 'pos', 'atm', 'ussd'] as const;
export type Channel = (typeof CHANNELS)[number];

export const TRANSACTION_STATUSES = ['successful', 'failed', 'pending', 'reversed'] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export const LEDGER_ENTRY_TYPES = ['debit', 'credit', 'reversal', 'refund'] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const SETTLEMENT_STATUSES = ['settled', 'failed', 'pending', 'not_applicable'] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const DISPUTE_REASON_CODES = [
  'unauthorised',
  'duplicate',
  'failed_transfer',
  'not_delivered',
  'other',
] as const;
export type DisputeReasonCode = (typeof DISPUTE_REASON_CODES)[number];

export const CLASSIFIED_TYPES = [
  'failed_transfer_debit',
  'duplicate_charge',
  'unauthorised_payment',
  'merchant_non_delivery',
  'legitimate_transaction',
  'unknown',
] as const;
export type ClassifiedType = (typeof CLASSIFIED_TYPES)[number];

export const DISPUTE_STATUSES = [
  'queued',
  'investigating',
  'awaiting_review',
  'resolved',
  'rejected',
  'escalated',
  'failed',
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const REVIEW_STATES = ['awaiting_review', 'escalated'] as const;

export const TERMINAL_DISPUTE_STATUSES = ['resolved', 'rejected', 'failed'] as const;

export const RESOLUTION_ACTIONS = ['reverse_debit', 'refund_duplicate', 'none'] as const;
export type ResolutionAction = (typeof RESOLUTION_ACTIONS)[number];

export const RESOLVERS = ['agent', 'analyst'] as const;
export type Resolver = (typeof RESOLVERS)[number];

export const INVESTIGATION_STATUSES = ['running', 'completed', 'failed'] as const;
export type InvestigationStatus = (typeof INVESTIGATION_STATUSES)[number];

export const AGENT_OUTCOMES = ['auto_resolve', 'escalate', 'reject'] as const;
export type AgentOutcome = (typeof AGENT_OUTCOMES)[number];

export const RECOMMENDED_ACTIONS = [
  'reverse_debit',
  'refund_duplicate',
  'none',
  'manual_review',
] as const;
export type RecommendedAction = (typeof RECOMMENDED_ACTIONS)[number];

export const POLICY_DISPOSITIONS = ['auto_resolve', 'needs_review'] as const;
export type PolicyDisposition = (typeof POLICY_DISPOSITIONS)[number];

export const POLICY_REASON_CODES = [
  'evidence_validation_failed',
  'fraud_suspected',
  'review_type',
  'above_value_cap',
  'rejection_needs_confirmation',
  'agent_escalated',
  'low_confidence',
  'type_not_auto_eligible',
  'adverse_requires_human',
  'compliance_review',
  'action_type_mismatch',
  'insufficient_evidence',
  'recommend_only_mode',
  'execution_blocked',
  'fx_rate_missing',
] as const;
export type PolicyReasonCode = (typeof POLICY_REASON_CODES)[number];

export const EXECUTION_MODES = ['execute', 'recommend_only'] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const AGENT_STEP_KINDS = ['model', 'tool', 'system'] as const;
export type AgentStepKind = (typeof AGENT_STEP_KINDS)[number];

export const ANALYST_ACTIONS = [
  'approve',
  'override',
  'escalate',
  'edit_message',
  'retry',
] as const;
export type AnalystAction = (typeof ANALYST_ACTIONS)[number];

export const EXPECTED_DISPOSITIONS = POLICY_DISPOSITIONS;

export const AI_PROFILE_KINDS = ['hosted', 'onprem'] as const;
export type AiProfileKind = (typeof AI_PROFILE_KINDS)[number];

export const ID_PREFIXES = {
  customer: 'cus_',
  merchant: 'mer_',
  device: 'dev_',
  transaction: 'txn_',
  ledgerEntry: 'led_',
  settlement: 'stl_',
  dispute: 'dsp_',
  investigation: 'inv_',
  step: 'stp_',
  analystAction: 'act_',
  demoCase: 'dmo_',
  staff: 'usr_',
  accessEvent: 'acc_',
  workspace: 'ws_',
  apiKey: 'key_',
  connection: 'con_',
  tool: 'tol_',
  toolVersion: 'tv_',
  toolCheck: 'chk_',
  intakeEndpoint: 'ine_',
  caseType: 'ct_',
  caseTypeVersion: 'ctv_',
  case: 'cas_',
  ledgerRecord: 'lgr_',
  ledgerBlock: 'blk_',
  ledgerAnchor: 'anc_',
  action: 'axn_',
  actionEvent: 'aev_',
  webhookEndpoint: 'whk_',
  breakGlassGrant: 'bgg_',
  safetyProposal: 'psc_',
  webhookDelivery: 'wdl_',
  tenantInvite: 'tin_',
} as const;
export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES];

export const ACCESS_ACTIONS = [
  'invited',
  'role_changed',
  'suspended',
  'reinstated',
  'first_sign_in',
  'password_reset',
  'password_changed',
  'mfa_recovery_used',
  'mfa_recovery_regenerated',
  'mfa_reset',
] as const;
export type AccessAction = (typeof ACCESS_ACTIONS)[number];

export const WORKSPACE_STATUSES = ['active', 'suspended'] as const;
export type WorkspaceStatus = (typeof WORKSPACE_STATUSES)[number];

export const CONNECTION_AUTH_TYPES = ['none', 'bearer', 'api_key_header', 'basic'] as const;
export type ConnectionAuthType = (typeof CONNECTION_AUTH_TYPES)[number];

export const DEFINITION_STATUSES = ['active', 'archived'] as const;
export type DefinitionStatus = (typeof DEFINITION_STATUSES)[number];

export const CASE_STATES = DISPUTE_STATUSES;
export type CaseState = DisputeStatus;

export const CASE_QUEUES = ['compliance'] as const;
export type CaseQueue = (typeof CASE_QUEUES)[number];

export const LEDGER_KINDS = [
  'system',
  'model',
  'tool_call',
  'tool_result',
  'decision',
  'disposition',
  'action_transition',
  'analyst_action',
  'config_change',
  'access',
  'break_glass_grant',
  'break_glass_read',
  'suspension',
  'anchor_attempt',
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export const ACTION_STATES = [
  'proposed',
  'awaiting_approval',
  'approved',
  'rejected',
  'shadow',
  'sent',
  'confirmed',
  'failed',
  'retrying',
  'failed_final',
] as const;
export type ActionState = (typeof ACTION_STATES)[number];

export const ANCHOR_KINDS = ['webhook', 'write_once_storage', 'public_timestamp'] as const;
export type AnchorKind = (typeof ANCHOR_KINDS)[number];

export const ANCHOR_STATUSES = ['pending', 'sent', 'confirmed', 'failed'] as const;
export type AnchorStatus = (typeof ANCHOR_STATUSES)[number];

export const WEBHOOK_STATUSES = ['active', 'disabled'] as const;
export type WebhookStatus = (typeof WEBHOOK_STATUSES)[number];
