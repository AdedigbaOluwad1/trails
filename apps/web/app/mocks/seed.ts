import type {
  Action,
  ApiKey,
  BreakGlassGrant,
  CaseDetail,
  CaseListItem,
  CaseSupportView,
  CaseTrace,
  CaseTypeDefinition,
  CaseTypeVersion,
  Connection,
  LedgerAnchor,
  LedgerBlock,
  SafetySettings,
  Tenant,
  ToolCheck,
  ToolDefinition,
  ToolHealth,
  ToolVersion,
  WebhookEndpoint,
} from '~/api/generated/model';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const NOW = Date.now();

export function hex(seed: string): string {
  let out = '';
  let h = 2166136261;
  for (let i = 0; out.length < 64; i += 1) {
    h ^= seed.charCodeAt(i % seed.length) + i;
    h = Math.imul(h, 16777619) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out.slice(0, 64);
}

function health(
  state: ToolHealth['state'],
  latency: number | null,
  drift = false,
  detail: string | null = null,
): ToolHealth {
  return {
    state,
    latency_ms: latency,
    last_checked_at: NOW - 4 * MIN,
    consecutive_failures: state === 'red' ? 4 : 0,
    consecutive_passes: state === 'green' ? 31 : 0,
    drift,
    drift_detail: detail,
  };
}

function toolDefinition(
  name: string,
  description: string,
  path: string,
  field: string,
): ToolDefinition {
  return {
    name,
    description,
    connection: 'demo-bank',
    request: { method: 'GET', path },
    inputs: {
      reference: {
        type: 'string',
        description: 'The case reference',
        bind: { from: 'case.reference' },
      },
    },
    response: {
      example: { data: { status: 'failed', amount: 250000 } },
      fields: [
        { path: field, meaning: 'Status reported by the bank', enum: ['failed', 'successful'] },
        { path: 'data.amount', meaning: 'Amount in minor units', kind: 'money_minor' },
      ],
      max_bytes: 65536,
      cache_seconds: 0,
    },
    limits: { timeout_ms: 8000, per_minute: 60 },
    health: { probe_input: { reference: 'REF-1001' }, interval_seconds: 300 },
  };
}

export interface ToolRecord {
  id: string;
  versions: ToolVersion[];
  status: 'active' | 'archived';
  health: ToolHealth;
  checks: ToolCheck[];
}

function checks(id: string, failing: boolean): ToolCheck[] {
  return Array.from({ length: 12 }, (_, i) => ({
    id: `${id}_chk_${i}`,
    checked_at: NOW - i * 5 * MIN,
    ok: !(failing && i < 4),
    latency_ms: failing && i < 4 ? null : 120 + ((i * 37) % 90),
    drift: false,
    error: failing && i < 4 ? 'Connection timed out after 8000 ms' : null,
    source: i % 3 === 0 ? 'investigation' : 'probe',
  }));
}

function toolRecord(id: string, def: ToolDefinition, h: ToolHealth, failing = false): ToolRecord {
  return {
    id,
    status: 'active',
    health: h,
    checks: checks(id, failing),
    versions: [
      {
        id: `${id}_v1`,
        version: 1,
        definition: def,
        definition_hash: hex(id),
        created_by: 'admin@acme.test',
        created_at: NOW - 6 * DAY,
      },
    ],
  };
}

export const TOOLS: ToolRecord[] = [
  toolRecord(
    'tool_txn',
    toolDefinition(
      'get_transaction',
      'Fetch a transaction and its status from the bank.',
      '/transaction/{reference}',
      'data.status',
    ),
    health('green', 142),
  ),
  toolRecord(
    'tool_customer',
    toolDefinition(
      'get_customer_profile',
      'Fetch the customer profile and risk segment.',
      '/customer/{reference}',
      'data.status',
    ),
    health('green', 188),
  ),
  toolRecord(
    'tool_settlement',
    toolDefinition(
      'get_settlement_status',
      'Fetch settlement status for a transaction.',
      '/settlement/{reference}',
      'data.status',
    ),
    health(
      'amber',
      611,
      true,
      'data.settled_at was a string in the sample and is now a number in the live response.',
    ),
  ),
  toolRecord(
    'tool_merchant',
    toolDefinition(
      'get_merchant_info',
      'Fetch merchant details for a card payment.',
      '/merchant/{reference}',
      'data.status',
    ),
    health('red', null),
    true,
  ),
];

export const CONNECTIONS: Connection[] = [
  {
    id: 'con_demo',
    name: 'demo-bank',
    base_url: 'https://demo-bank.trails.test',
    allowed_hosts: ['demo-bank.trails.test'],
    auth_type: 'bearer',
    test_path: null,
    auth_header_name: null,
    has_secret: true,
    secret_updated_at: NOW - 12 * DAY,
    tools_using: 4,
    created_at: NOW - 30 * DAY,
    updated_at: NOW - 12 * DAY,
  },
  {
    id: 'con_core',
    name: 'core-ledger',
    base_url: 'https://core.acme.test',
    allowed_hosts: ['core.acme.test', 'core-eu.acme.test'],
    auth_type: 'api_key_header',
    test_path: null,
    auth_header_name: 'X-Api-Key',
    has_secret: false,
    secret_updated_at: null,
    tools_using: 0,
    created_at: NOW - 3 * DAY,
    updated_at: NOW - 3 * DAY,
  },
];

export const CASE_TYPE_DEFINITION: CaseTypeDefinition = {
  key: 'failed-withdrawal',
  name: 'Failed withdrawal',
  instructions:
    'Check whether the customer was debited for a withdrawal that failed. If the debit has no matching payout, recommend reversing it.',
  sla_hours: 72,
  intake: {
    fields: [
      {
        key: 'reference',
        label: 'Reference',
        type: 'string',
        required: true,
        free_text: false,
        sensitive: false,
      },
      {
        key: 'amount_minor',
        label: 'Amount',
        type: 'money_minor',
        required: true,
        free_text: false,
        sensitive: false,
      },
      {
        key: 'customer_note',
        label: 'Customer note',
        type: 'string',
        required: false,
        free_text: true,
        sensitive: false,
      },
    ],
    amount_field: 'amount_minor',
    reference_field: 'reference',
  },
  tools: [
    { name: 'get_transaction', required: true },
    { name: 'get_customer_profile', required: true },
    { name: 'get_settlement_status', required: false },
  ],
  outcomes: [
    { key: 'reverse_debit', label: 'Reverse the debit', auto_eligible: true, adverse: false },
    { key: 'no_action', label: 'No action needed', auto_eligible: true, adverse: true },
    { key: 'manual_review', label: 'Needs a person', auto_eligible: false, adverse: false },
  ],
  actions: [
    {
      kind: 'external',
      key: 'reverse_debit',
      on_outcome: 'reverse_debit',
      delivery: { type: 'webhook', endpoint: 'bank_reversal' },
      params: {
        reference: { from: 'case.reference' },
        amount_minor: { from: 'case.amount_minor' },
      },
      requires_approval: true,
    },
  ],
  rules: [
    {
      id: 'high_value_review',
      description: 'Large amounts always go to a person.',
      when: { fact: 'case.amount_minor', gt: 500000 },
      then: { disposition: 'needs_review', reason: 'above_value_cap' },
    },
    {
      id: 'confident_auto',
      description: 'Confident decisions on small amounts resolve on their own.',
      when: {
        all: [
          { fact: 'decision.confidence', gte: 0.85 },
          { fact: 'case.amount_minor', lte: 500000 },
        ],
      },
      then: { disposition: 'auto_resolve', reason: 'confident_small' },
    },
  ],
  default: { disposition: 'needs_review', reason: 'no_rule_matched' },
};

export const CASE_TYPE_VERSIONS: NonNullable<CaseTypeVersion>[] = [
  {
    id: 'ctv_1',
    version: 1,
    definition: CASE_TYPE_DEFINITION,
    definition_hash: hex('ctv_1'),
    published_by: 'admin@acme.test',
    created_at: NOW - 5 * DAY,
  },
];

const STATES = [
  'awaiting_review',
  'awaiting_review',
  'investigating',
  'resolved',
  'escalated',
  'resolved',
  'queued',
  'failed',
] as const;

export const CASES: CaseListItem[] = STATES.map((state, i): CaseListItem => ({
  id: `cas_${1001 + i}`,
  case_type: 'failed-withdrawal',
  case_type_name: 'Failed withdrawal',
  external_ref: `REF-${1001 + i}`,
  state,
  amount_minor: [250000, 780000, 42000, 120000, 960000, 35000, 88000, 15000][i] ?? 10000,
  currency: 'NGN',
  outcome: state === 'queued' || state === 'investigating' ? null : 'reverse_debit',
  confidence: state === 'queued' || state === 'investigating' ? null : 0.62 + i * 0.04,
  disposition: (state === 'resolved'
    ? 'auto_resolve'
    : state === 'awaiting_review'
      ? 'needs_review'
      : null) as CaseListItem['disposition'],
  pending_action: i < 2,
  queue: null,
  due_at: NOW + (72 - i * 9) * HOUR,
  created_at: NOW - (i + 1) * 5 * HOUR,
}));

export function fullCase(item: CaseListItem): CaseDetail {
  const decided = item.outcome !== null;
  return {
    view: 'full',
    id: item.id,
    case_type: item.case_type,
    case_type_name: item.case_type_name,
    case_type_version_id: 'ctv_1',
    case_type_version: 1,
    external_ref: item.external_ref,
    state: item.state,
    sensitive: false,
    queue: null,
    masked_fields: [],
    outcomes: [
      { key: 'reverse_debit', label: 'Reverse the debit' },
      { key: 'manual_review', label: 'Manual review' },
    ],
    notes: [],
    intake: {
      reference: item.external_ref,
      amount_minor: item.amount_minor,
      customer_note: 'I was debited but the cash never came out.',
    },
    amount_minor: item.amount_minor,
    currency: item.currency,
    resolved_by: item.state === 'resolved' ? 'agent' : null,
    resolved_at: item.state === 'resolved' ? NOW - 2 * HOUR : null,
    due_at: item.due_at,
    created_at: item.created_at,
    updated_at: NOW - HOUR,
    investigation: decided
      ? {
          id: `inv_${item.id}`,
          attempt: 1,
          status: 'completed',
          profile: 'onprem',
          model: 'qwen3.6',
          case_type_version_id: 'ctv_1',
          tool_versions: {
            get_transaction: 'tool_txn_v1',
            get_customer_profile: 'tool_customer_v1',
          },
          decision: {
            outcome: 'reverse_debit',
            confidence: item.confidence ?? 0.7,
            summary: 'The debit has no matching payout, so reversing it is the right outcome.',
            evidence: [
              {
                step_id: '3',
                path: 'data.status',
                quote: 'failed',
                supports: 'The bank reports the withdrawal as failed.',
              },
            ],
            flags: [],
            message_to_requester: 'We are reversing the debit. It should return within a day.',
          },
          disposition: item.disposition,
          disposition_reasons: item.disposition === 'needs_review' ? ['low_confidence'] : [],
          evidence: [
            {
              step_id: '3',
              path: 'data.status',
              quote: 'failed',
              supports: 'The bank reports the withdrawal as failed.',
              verified: true,
              problem: null,
              value: 'failed',
            },
            {
              step_id: '4',
              path: 'data.settled_at',
              quote: 'none',
              supports: 'No settlement exists for this reference.',
              verified: false,
              problem: 'The quoted text was not found at this path.',
              value: null,
            },
          ],
          evidence_valid: false,
          steps_count: 6,
          tokens_in: 4210,
          tokens_out: 388,
          error: null,
          started_at: NOW - 3 * HOUR,
          finished_at: NOW - 3 * HOUR + 40_000,
        }
      : null,
    actions: ACTIONS.filter((a) => a.case_id === item.id),
    message_to_requester: decided ? 'We are reversing the debit.' : null,
    ledger_entry_count: decided ? 9 : 2,
  };
}

export function supportCase(item: CaseListItem): CaseSupportView {
  return {
    view: 'support',
    id: item.id,
    case_type_name: item.case_type_name,
    external_ref: item.external_ref,
    state: item.state,
    status_text: item.outcome
      ? "We've checked the records and a specialist is reviewing the result."
      : "We're checking the payment records now.",
    next_step: item.outcome
      ? 'A disputes analyst confirms the result before anything changes.'
      : 'The records are checked automatically, usually within minutes.',
    owner: item.outcome ? 'Disputes team' : 'Automatic check',
    reply_draft: `Thank you for getting in touch. We're checking your ${item.case_type_name.toLowerCase()} (reference ${item.external_ref ?? item.id}) and will update you soon.`,
    notes: [],
    due_at: item.due_at,
    created_at: item.created_at,
    resolved_at: item.state === 'resolved' ? NOW - 2 * HOUR : null,
  };
}

export function traceFor(id: string): CaseTrace {
  const kinds = ['system', 'model', 'tool_call', 'tool_result', 'decision', 'disposition'] as const;
  return {
    case_id: id,
    investigation_id: `inv_${id}`,
    currency: 'NGN',
    timeline: {
      hops: [
        {
          order: 1,
          label: 'Debited from the customer',
          reached: true,
          step_ref: 'S1',
          tool: 'get_transaction',
        },
        {
          order: 2,
          label: 'Settled with the bank',
          reached: false,
          step_ref: 'S1',
          tool: 'get_transaction',
        },
      ],
      stopped_at: 2,
    },
    steps: kinds.map((kind, i) => ({
      ws_seq: 100 + i,
      seq: i + 1,
      kind,
      tool: kind.startsWith('tool') ? 'get_transaction' : null,
      tool_version_id: kind.startsWith('tool') ? 'tool_txn_v1' : null,
      input: kind === 'tool_call' ? { reference: 'REF-1001' } : null,
      output: kind === 'tool_result' ? { data: { status: 'failed', amount: 250000 } } : null,
      step_ref: kind === 'tool_result' ? 'S1' : null,
      title:
        kind === 'tool_result'
          ? 'Checked the transaction'
          : kind === 'system'
            ? 'Investigation started'
            : 'Decided what to check',
      sentence:
        kind === 'tool_result'
          ? 'Looked up the disputed transaction. Transaction status: failed; Amount: ₦2,500.00.'
          : kind === 'system'
            ? 'Started the investigation, attempt 1.'
            : 'Decided to check the transaction.',
      tool_ok: kind === 'tool_result' ? true : null,
      tool_error: null,
      facts:
        kind === 'tool_result'
          ? [
              {
                path: 'data.status',
                label: 'Transaction status',
                kind: 'text' as const,
                value: 'failed',
                masked: false,
                documented: true,
              },
              {
                path: 'data.amount',
                label: 'Amount',
                kind: 'money_minor' as const,
                value: 250000,
                masked: false,
                documented: true,
              },
            ]
          : null,
      latency_ms: 40 + i * 20,
      hash: hex(`${id}${i}`),
      created_at: NOW - 3 * HOUR + i * 5000,
    })),
  };
}

function action(
  id: string,
  caseId: string,
  state: Action['state'],
  shadow: boolean,
  amount: number,
): Action {
  const payload = { reference: `REF-${caseId.slice(4)}`, amount_minor: amount, currency: 'NGN' };
  return {
    inquiry: null,
    id,
    case_id: caseId,
    case_ref: null,
    investigation_id: `inv_${caseId}`,
    action_key: 'reverse_debit',
    kind: 'external',
    outcome: 'reverse_debit',
    state,
    shadow,
    amount_minor: amount,
    currency: 'NGN',
    requires_approval: true,
    payload,
    payload_hash: hex(JSON.stringify(payload)),
    evidence_summary: 'The bank reports the withdrawal as failed and no payout exists.',
    events: [
      {
        id: `${id}_e1`,
        seq: 1,
        state: 'proposed',
        actor: 'agent',
        reason: null,
        payload_hash: hex(JSON.stringify(payload)),
        ledger_entry_id: null,
        created_at: NOW - 2 * HOUR,
      },
    ],
    created_at: NOW - 2 * HOUR,
    updated_at: NOW - 2 * HOUR,
  };
}

export const ACTIONS: Action[] = [
  action('act_1', 'cas_1001', 'awaiting_approval', false, 250000),
  action('act_2', 'cas_1002', 'awaiting_approval', false, 780000),
  action('act_3', 'cas_1003', 'shadow', true, 42000),
  action('act_4', 'cas_1006', 'confirmed', false, 35000),
];

export const SAFETY: SafetySettings = {
  auto_resolve_enabled: false,
  auto_execute_enabled: false,
  shadow_mode: true,
  kill_switch: false,
  daily_amount_cap_minor: 2_000_000,
  daily_action_limit: 50,
  admin_count: 2,
  pending_changes: [],
  updated_at: NOW - 2 * DAY,
};

export const API_KEYS: ApiKey[] = [
  {
    id: 'key_1',
    name: 'Core banking intake',
    key_prefix: 'trk_live_8f2a',
    created_by: 'admin@acme.test',
    created_at: NOW - 20 * DAY,
    last_used_at: NOW - 3 * HOUR,
    revoked_at: null,
  },
];

export const WEBHOOKS: WebhookEndpoint[] = [
  {
    id: 'whk_1',
    name: 'Bank reversal',
    url: 'https://hooks.acme.test/reversal',
    events: ['action.approved', 'action.sent'],
    status: 'active',
    last_delivery_at: NOW - HOUR,
    last_delivery_ok: true,
    created_at: NOW - 10 * DAY,
  },
];

export const BREAK_GLASS: BreakGlassGrant[] = [];

export const BLOCK: LedgerBlock = {
  id: 'blk_42',
  workspace_id: 'ws_demo',
  block_no: 42,
  prev_block_hash: hex('blk_41'),
  first_ws_seq: 401,
  last_ws_seq: 420,
  entry_count: 20,
  merkle_root: hex('root42'),
  encoding_version: 1,
  sealed_at: NOW - 40 * MIN,
  hash: hex('blk_42'),
  signature: hex('sig42') + hex('sig42b'),
  signing_key_id: 'key_2026_01',
  signing_algorithm: 'Ed25519',
};

export const ANCHORS: LedgerAnchor[] = [
  {
    id: 'anc_1',
    block_id: 'blk_42',
    kind: 'webhook',
    status: 'confirmed',
    attempt: 1,
    reference: 'ack-9921',
    head_hash: hex('blk_42'),
    detail: null,
    created_at: NOW - 38 * MIN,
  },
  {
    id: 'anc_2',
    block_id: 'blk_41',
    kind: 'write_once_storage',
    status: 'sent',
    attempt: 1,
    reference: null,
    head_hash: hex('blk_41'),
    detail: null,
    created_at: NOW - 3 * HOUR,
  },
];

export const TENANTS: Tenant[] = [
  tenant('ws_demo', 'Acme Bank', 'acme-bank', 'pilot', 'ng', 'active', 1240, 8),
  tenant('ws_two', 'Kora Pay', 'kora-pay', 'standard', 'gh', 'active', 310, 5),
  tenant('ws_three', 'Savanna MFB', 'savanna-mfb', 'pilot', 'ng', 'suspended', 4, 2),
];

function tenant(
  id: string,
  name: string,
  slug: string,
  plan: string,
  region: string,
  status: Tenant['status'],
  cases: number,
  members: number,
): Tenant {
  const small = cases < 10;
  return {
    id,
    name,
    slug,
    plan,
    region,
    status,
    created_at: NOW - 60 * DAY,
    usage: {
      cases_opened: { value: small ? null : cases, below_threshold: small },
      investigations: { value: small ? null : cases + 40, below_threshold: small },
      tokens: { value: small ? null : cases * 5200, below_threshold: small },
      cost_minor: small ? null : cases * 310,
      actions_sent: { value: small ? null : Math.round(cases / 4), below_threshold: small },
    },
    tool_health: { unknown: 0, green: 3, amber: 1, red: status === 'suspended' ? 1 : 0 },
    member_count: members,
  };
}
