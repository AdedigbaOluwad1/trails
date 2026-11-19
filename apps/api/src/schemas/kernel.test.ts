import { describe, expect, it } from 'vitest';
import { actionDefinitionSchema } from './actionDefs';
import { PERMISSION_NAMES, ROLE_NAMES } from './access';
import { caseTypeDefinitionSchema, decisionSchema } from './caseTypes';
import { caseViewSchema } from './cases';
import { connectionSchema, createConnectionBodySchema } from './connections';
import { ruleExpressionSchema, ruleSetSchema } from './rules';
import { toolDefinitionSchema } from './tools';

const tool = {
  name: 'get_transaction',
  description: 'Look up one payment by reference. Use it first.',
  connection: 'paystack',
  request: { method: 'GET', path: '/transaction/verify/{reference}' },
  inputs: { reference: { type: 'string', bind: { from: 'case.reference' } } },
  response: {
    example: { status: true, data: { status: 'success', amount: 250000 } },
    fields: [
      { path: 'data.status', meaning: 'success, failed or abandoned', enum: ['success', 'failed'] },
      { path: 'data.amount', meaning: 'Amount in minor units', kind: 'money_minor' },
      { path: 'data.customer.email', meaning: 'Payer email', mask: 'email' },
    ],
    max_bytes: 65536,
    cache_seconds: 30,
  },
  limits: { timeout_ms: 8000, per_minute: 60 },
  health: { probe_input: { reference: 'probe_ref_001' }, interval_seconds: 300 },
};

const reverseAction = {
  key: 'reverse_withdrawal',
  kind: 'external',
  on_outcome: 'reverse',
  delivery: { type: 'webhook', endpoint: 'ledger_reversal' },
  params: {
    transaction_ref: { from: 'case.transaction_ref' },
    amount_minor: { from: 'case.amount_minor' },
    reason_code: { const: 'FAILED_DISPENSE' },
    idempotency_key: { from: 'action.id' },
  },
  requires_approval: true,
  confirm_with: { tool: 'get_ledger_entry', expect: { path: 'data.reversed', eq: true } },
  max_amount_minor: 5000000,
};

const caseType = {
  key: 'failed-withdrawal',
  name: 'Failed withdrawal',
  instructions: 'Investigate whether the money left the account and was not dispensed.',
  sla_hours: 72,
  intake: {
    fields: [
      { key: 'transaction_ref', label: 'Transaction reference', type: 'string' },
      { key: 'amount_minor', label: 'Amount', type: 'money_minor' },
      { key: 'customer_note', label: 'Customer note', type: 'string', free_text: true },
    ],
    amount_field: 'amount_minor',
    reference_field: 'transaction_ref',
  },
  tools: [
    { name: 'get_transaction', required: true },
    { name: 'get_ledger_entry', required: false },
  ],
  outcomes: [
    { key: 'reverse', label: 'Reverse', auto_eligible: true },
    { key: 'reject', label: 'Reject', auto_eligible: false },
    { key: 'escalate', label: 'Escalate', auto_eligible: false },
  ],
  actions: [reverseAction],
  rules: [
    {
      id: 'auto_reverse_small_confident',
      when: {
        all: [
          { fact: 'decision.outcome', eq: 'reverse' },
          { fact: 'decision.confidence', gte: 0.9 },
          { fact: 'case.amount_minor', lte: 5000000 },
          { fact: 'evidence.count', gte: 2 },
        ],
      },
      then: { disposition: 'auto_resolve', reason: 'routine_reversal' },
    },
  ],
};

describe('tool definition', () => {
  it('accepts the documented example', () => {
    expect(toolDefinitionSchema.safeParse(tool).success).toBe(true);
  });

  it('rejects a free-text input the model supplies without a pattern or enum', () => {
    const result = toolDefinitionSchema.safeParse({
      ...tool,
      inputs: { reference: { type: 'string' } },
    });
    expect(result.success).toBe(false);
  });

  it('accepts a free-text input once it has a pattern', () => {
    const result = toolDefinitionSchema.safeParse({
      ...tool,
      inputs: { reference: { type: 'string', pattern: '^[A-Za-z0-9_-]{6,40}$' } },
    });
    expect(result.success).toBe(true);
  });

  it('rejects a path placeholder with no matching input', () => {
    const result = toolDefinitionSchema.safeParse({
      ...tool,
      request: { method: 'GET', path: '/transaction/verify/{missing}' },
    });
    expect(result.success).toBe(false);
  });

  it.each(['POST', 'DELETE'])('rejects the %s method', (method) => {
    const result = toolDefinitionSchema.safeParse({
      ...tool,
      request: { method, path: '/x' },
    });
    expect(result.success).toBe(false);
  });

  it.each(['https://evil.example/x', 'x', '/a b', '/a?x=1'])('rejects the path %s', (path) => {
    const result = toolDefinitionSchema.safeParse({ ...tool, request: { method: 'GET', path } });
    expect(result.success).toBe(false);
  });

  it('applies defaults for limits and response caps', () => {
    const parsed = toolDefinitionSchema.parse({
      ...tool,
      limits: undefined,
      response: { ...tool.response, max_bytes: undefined, cache_seconds: undefined },
    });
    expect(parsed.limits).toEqual({ timeout_ms: 8000, per_minute: 60 });
    expect(parsed.response.max_bytes).toBe(65536);
    expect(parsed.response.cache_seconds).toBe(0);
  });
});

describe('rule expressions', () => {
  it('accepts nested all, any and not', () => {
    const expr = {
      all: [
        { fact: 'decision.outcome', in: ['reverse', 'refund'] },
        {
          any: [
            { fact: 'tool.get_settlement.data.settled', eq: false },
            { not: { fact: 'evidence.count', lt: 1 } },
          ],
        },
      ],
    };
    expect(ruleExpressionSchema.safeParse(expr).success).toBe(true);
  });

  it.each([
    ['unknown fact root', { fact: 'secret.key', eq: 1 }],
    ['two operators', { fact: 'case.amount_minor', gt: 1, lt: 5 }],
    ['no operator', { fact: 'case.amount_minor' }],
    ['empty all', { all: [] }],
    ['script', { fact: 'case.amount_minor', eq: 'x', run: 'alert(1)' }],
    ['non-numeric gt', { fact: 'case.amount_minor', gt: 'ten' }],
  ])('rejects %s', (_name, expr) => {
    expect(ruleExpressionSchema.safeParse(expr).success).toBe(false);
  });

  it('rejects duplicate rule ids in a rule set', () => {
    const rule = {
      id: 'r1',
      when: { fact: 'evidence.count', gte: 1 },
      then: { disposition: 'needs_review', reason: 'x_y' },
    };
    const result = ruleSetSchema.safeParse({
      rules: [rule, rule],
      default: { disposition: 'needs_review', reason: 'no_rule_matched' },
    });
    expect(result.success).toBe(false);
  });
});

describe('action definition', () => {
  it('accepts the documented external action', () => {
    expect(actionDefinitionSchema.safeParse(reverseAction).success).toBe(true);
  });

  it('refuses to bind a parameter from the decision', () => {
    const result = actionDefinitionSchema.safeParse({
      ...reverseAction,
      params: { amount_minor: { from: 'decision.amount_minor' } },
    });
    expect(result.success).toBe(false);
  });

  it('refuses to bind a parameter from evidence or free text', () => {
    for (const from of ['evidence.count', 'decision.summary', 'model.output']) {
      const result = actionDefinitionSchema.safeParse({
        ...reverseAction,
        params: { x: { from } },
      });
      expect(result.success).toBe(false);
    }
  });

  it('accepts binds from the case, a tool result, a constant and the action id', () => {
    const result = actionDefinitionSchema.safeParse({
      ...reverseAction,
      params: {
        account: { from: 'case.account' },
        reference: { from: 'tool.get_transaction.data.reference' },
        version: { const: 1 },
        idempotency_key: { from: 'action.id' },
      },
    });
    expect(result.success).toBe(true);
  });

  it('accepts an internal action and defaults it to no approval', () => {
    const parsed = actionDefinitionSchema.parse({
      key: 'escalate_to_team',
      kind: 'internal',
      on_outcome: 'escalate',
      operation: 'escalate',
    });
    expect(parsed.requires_approval).toBe(false);
  });

  it('defaults an external action to requiring approval', () => {
    const parsed = actionDefinitionSchema.parse({ ...reverseAction, requires_approval: undefined });
    expect(parsed.requires_approval).toBe(true);
  });
});

describe('case type definition', () => {
  it('accepts a complete definition and fills the default disposition', () => {
    const parsed = caseTypeDefinitionSchema.parse(caseType);
    expect(parsed.default).toEqual({ disposition: 'needs_review', reason: 'no_rule_matched' });
  });

  it('treats an outcome with no adverse flag as adverse', () => {
    const parsed = caseTypeDefinitionSchema.parse(caseType);
    expect(parsed.outcomes.every((o) => o.adverse)).toBe(true);
    const marked = caseTypeDefinitionSchema.parse({
      ...caseType,
      outcomes: [{ ...caseType.outcomes[0]!, adverse: false }, ...caseType.outcomes.slice(1)],
    });
    expect(marked.outcomes[0]!.adverse).toBe(false);
  });

  it('rejects an action that names a missing outcome', () => {
    const result = caseTypeDefinitionSchema.safeParse({
      ...caseType,
      actions: [{ ...reverseAction, on_outcome: 'refund' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects confirming with a tool the case type does not use', () => {
    const result = caseTypeDefinitionSchema.safeParse({
      ...caseType,
      tools: [{ name: 'get_transaction', required: true }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects duplicate outcome keys and duplicate intake keys', () => {
    expect(
      caseTypeDefinitionSchema.safeParse({
        ...caseType,
        outcomes: [caseType.outcomes[0], caseType.outcomes[0]],
      }).success,
    ).toBe(false);
    expect(
      caseTypeDefinitionSchema.safeParse({
        ...caseType,
        intake: { fields: [caseType.intake.fields[0], caseType.intake.fields[0]] },
      }).success,
    ).toBe(false);
  });

  it('rejects an amount field that is not an intake field', () => {
    const result = caseTypeDefinitionSchema.safeParse({
      ...caseType,
      intake: { ...caseType.intake, amount_field: 'nope' },
    });
    expect(result.success).toBe(false);
  });

  it('requires values for an enum intake field', () => {
    const result = caseTypeDefinitionSchema.safeParse({
      ...caseType,
      intake: { fields: [{ key: 'channel', label: 'Channel', type: 'enum' }] },
    });
    expect(result.success).toBe(false);
  });
});

describe('decision', () => {
  it('accepts the documented decision', () => {
    const result = decisionSchema.safeParse({
      outcome: 'reverse',
      confidence: 0.94,
      summary: 'Debit succeeded, dispense failed, settlement never completed.',
      evidence: [
        { step_id: 'S2', path: 'data.status', quote: 'failed', supports: 'dispense failed' },
      ],
      flags: ['none'],
      message_to_requester: 'We are reversing the debit.',
    });
    expect(result.success).toBe(true);
  });

  it.each([-0.1, 1.1])('rejects a confidence of %s', (confidence) => {
    const result = decisionSchema.safeParse({
      outcome: 'reverse',
      confidence,
      summary: 's',
      evidence: [],
      flags: [],
    });
    expect(result.success).toBe(false);
  });
});

describe('connection', () => {
  const base = {
    name: 'paystack',
    base_url: 'https://api.paystack.co',
    allowed_hosts: ['api.paystack.co'],
    auth_type: 'bearer',
    secret: 'sk_test_x',
  };

  it('accepts a bearer connection with a secret', () => {
    expect(createConnectionBodySchema.safeParse(base).success).toBe(true);
  });

  it('rejects http, a missing secret and a header connection with no header name', () => {
    expect(
      createConnectionBodySchema.safeParse({ ...base, base_url: 'http://x.example' }).success,
    ).toBe(false);
    expect(createConnectionBodySchema.safeParse({ ...base, secret: undefined }).success).toBe(
      false,
    );
    expect(
      createConnectionBodySchema.safeParse({ ...base, auth_type: 'api_key_header' }).success,
    ).toBe(false);
  });

  it('rejects an IP address or a bare host in the allow-list', () => {
    for (const host of ['10.0.0.1', 'intranet', 'https://api.example.com']) {
      expect(createConnectionBodySchema.safeParse({ ...base, allowed_hosts: [host] }).success).toBe(
        false,
      );
    }
  });

  it('accepts localhost and plain http only for the local machine', () => {
    const local = { ...base, base_url: 'http://localhost:8790', allowed_hosts: ['localhost'] };
    expect(createConnectionBodySchema.safeParse(local).success).toBe(true);
    expect(
      createConnectionBodySchema.safeParse({ ...local, base_url: 'http://api.example.com' })
        .success,
    ).toBe(false);
  });

  it('never exposes a secret field on the read shape', () => {
    expect(Object.keys(connectionSchema.shape)).not.toContain('secret');
    expect(Object.keys(connectionSchema.shape)).toContain('has_secret');
  });
});

describe('case view', () => {
  const support = {
    view: 'support',
    id: 'cas_1',
    case_type_name: 'Failed withdrawal',
    external_ref: null,
    state: 'queued',
    status_text: "We've received the request and the check is about to start.",
    next_step: 'The records are checked automatically, usually within minutes.',
    owner: 'Automatic check',
    reply_draft: "Thank you for getting in touch. We're checking your request now.",
    notes: [],
    due_at: 2,
    created_at: 1,
    resolved_at: null,
  };

  it('accepts the support view', () => {
    expect(caseViewSchema.safeParse(support).success).toBe(true);
  });

  it('rejects any extra field on the support view', () => {
    for (const extra of [
      'intake',
      'investigation',
      'actions',
      'evidence',
      'trace',
      'outcome',
      'message_to_requester',
    ]) {
      expect(caseViewSchema.safeParse({ ...support, [extra]: {} }).success).toBe(false);
    }
  });
});

describe('roles and permissions', () => {
  it('names the four roles', () => {
    expect([...ROLE_NAMES]).toEqual(['platform_operator', 'admin', 'analyst', 'support']);
  });

  it('has unique permission names', () => {
    expect(new Set(PERMISSION_NAMES).size).toBe(PERMISSION_NAMES.length);
  });
});
