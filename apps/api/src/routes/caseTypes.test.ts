import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { buildDecisionSpec } from '../agent/caseTypeDecision';
import { composeSystemPrompt, composeUserMessage } from '../agent/composer';
import { createGatewayRuntime, resolveCaseTools } from '../agent/gatewayRuntime';
import { runAgent } from '../agent/loop';
import type { AppEnv } from '../env';
import { DEMO_SCOPE } from '../db/scope';
import { disputes, staff } from '../db/schema';
import { getInvestigationById } from '../db/repos/investigations';
import { generateSeed, seedDatabase } from '../seed';
import { pinCaseTypeForInvestigation } from '../services/caseTypes';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { createScriptedProvider, toolTurn } from '../test/fakeProvider';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

const person = (id: string, staffId: string, role: string, workspaceId = 'ws_demo') => ({
  id,
  workspaceId,
  staffId,
  name: id,
  email: `${id}@bank.example`,
  role: role as 'admin',
  status: 'active' as const,
  createdAt: NOW,
  lastSignInAt: NOW,
});

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  sqlite
    .prepare(
      `insert into workspaces (id, name, slug, created_at, updated_at) values ('ws_other', 'Other', 'other', 1, 1)`,
    )
    .run();
  await db
    .insert(staff)
    .values([
      person('ada', '710001', 'admin'),
      person('tunde', '710002', 'analyst'),
      person('oth', '720001', 'admin', 'ws_other'),
    ]);
  sqlite
    .prepare(
      `insert into connections (id, workspace_id, name, base_url, allowed_hosts_json, auth_type, created_at, updated_at) values ('con_a', 'ws_demo', 'cards', 'https://api.cards.example', '["api.cards.example"]', 'none', 1, 1)`,
    )
    .run();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function call(method: string, path: string, body?: unknown, as = '710001') {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
  } as unknown as AppEnv;
  return createApp({ db }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'content-type': 'application/json', 'x-dev-user': as },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());

const toolDefinition = (name = 'check_payment') => ({
  name,
  description: 'Checks the status of a card payment.',
  connection: 'cards',
  request: { method: 'GET', path: '/payments/{reference}' },
  inputs: {
    reference: { type: 'string', pattern: '[a-z_0-9]+', bind: { from: 'case.reference' } },
  },
  response: {
    example: { status: 'failed' },
    fields: [{ path: 'status', meaning: 'Payment status' }],
  },
});

const caseTypeDefinition = (overrides: Record<string, unknown> = {}) => ({
  key: 'card-refund',
  name: 'Card refund',
  instructions: 'Check the payment status and decide whether to refund the customer.',
  sla_hours: 48,
  intake: {
    fields: [{ key: 'reference', label: 'Reference', type: 'string', pattern: '[a-z_0-9]+' }],
  },
  tools: [{ name: 'check_payment' }],
  outcomes: [
    { key: 'refund_customer', label: 'Refund', auto_eligible: true },
    { key: 'send_to_agent', label: 'Agent review', auto_eligible: false },
  ],
  rules: [
    {
      id: 'failed_payment',
      when: { fact: 'tool.check_payment.status', eq: 'failed' },
      then: { disposition: 'auto_resolve', reason: 'payment_failed' },
    },
  ],
  ...overrides,
});

const createTool = (name?: string) => call('POST', '/tools', { definition: toolDefinition(name) });
const createCaseType = async (definition = caseTypeDefinition(), as = '710001') => {
  const res = await call('POST', '/case-types', { definition }, as);
  return { res, body: await json(res) };
};

describe('case types', () => {
  beforeEach(async () => {
    expect((await createTool()).status).toBe(201);
  });

  it('creates a case type with version 1', async () => {
    const { res, body } = await createCaseType();
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ key: 'card-refund', name: 'Card refund' });
    expect(body.current.version).toBe(1);
    expect(body.versions).toHaveLength(1);
  });

  it('rejects a duplicate key', async () => {
    await createCaseType();
    expect((await createCaseType()).res.status).toBe(409);
  });

  it('rejects a tool that does not exist', async () => {
    const { res, body } = await createCaseType(
      caseTypeDefinition({ tools: [{ name: 'check_payment' }, { name: 'ghost_tool' }] }),
    );
    expect(res.status).toBe(400);
    expect(JSON.stringify(body)).toContain('ghost_tool');
  });

  it('rejects rules that use a tool or intake field the case type does not have', async () => {
    const a = await createCaseType(
      caseTypeDefinition({
        rules: [
          {
            id: 'bad_tool',
            when: { fact: 'tool.other_tool.status', eq: 'x' },
            then: { disposition: 'needs_review', reason: 'x_found' },
          },
        ],
      }),
    );
    expect(a.res.status).toBe(400);
    const b = await createCaseType(
      caseTypeDefinition({
        rules: [
          {
            id: 'bad_field',
            when: { fact: 'case.nope', eq: 'x' },
            then: { disposition: 'needs_review', reason: 'x_found' },
          },
        ],
      }),
    );
    expect(b.res.status).toBe(400);
  });

  it('publishes new versions without touching earlier ones', async () => {
    const { body } = await createCaseType();
    const before = sqlite.prepare('select * from case_type_versions').all();
    const second = await call('POST', `/case-types/${body.id}/versions`, {
      definition: caseTypeDefinition({ sla_hours: 24 }),
    });
    expect(second.status).toBe(201);
    expect((await json(second)).version).toBe(2);

    const after = sqlite.prepare('select * from case_type_versions order by version').all();
    expect(after).toHaveLength(2);
    expect(after[0]).toEqual(before[0]);

    const detail = await json(await call('GET', `/case-types/${body.id}`));
    expect(detail.current.version).toBe(2);
    expect(detail.current.definition.sla_hours).toBe(24);
    expect(detail.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
  });

  it('adds nothing when the definition is unchanged and refuses a key change', async () => {
    const { body } = await createCaseType();
    const same = await call('POST', `/case-types/${body.id}/versions`, {
      definition: caseTypeDefinition(),
    });
    expect((await json(same)).version).toBe(1);
    expect(sqlite.prepare('select count(*) as n from case_type_versions').get()).toEqual({ n: 1 });
    const renamed = await call('POST', `/case-types/${body.id}/versions`, {
      definition: caseTypeDefinition({ key: 'other-key' }),
    });
    expect(renamed.status).toBe(400);
  });

  it('lists case types and keeps workspaces apart', async () => {
    const { body } = await createCaseType();
    const mine = await json(await call('GET', '/case-types'));
    expect(mine.items[0]).toMatchObject({
      key: 'card-refund',
      current_version: 1,
      open_cases: 0,
    });
    expect((await json(await call('GET', '/case-types', undefined, '720001'))).items).toEqual([]);
    expect((await call('GET', `/case-types/${body.id}`, undefined, '720001')).status).toBe(404);
  });

  it('lets analysts read but not write', async () => {
    const { body } = await createCaseType();
    expect((await call('GET', `/case-types/${body.id}`, undefined, '710002')).status).toBe(200);
    expect(
      (await createCaseType(caseTypeDefinition({ key: 'other-one' }), '710002')).res.status,
    ).toBe(403);
  });
});

describe('investigations record exact versions', () => {
  it('stores the case type version and each tool version used, even after later edits', async () => {
    await createTool();
    const { body } = await createCaseType();
    const versionId = body.current.id as string;
    const pinned = await pinCaseTypeForInvestigation({ db, scope: DEMO_SCOPE }, versionId);

    await call('POST', `/tools/${(await json(await call('GET', '/tools'))).items[0].id}/versions`, {
      definition: { ...toolDefinition(), description: 'Checks the status of a card payment now.' },
    });
    await call('POST', `/case-types/${body.id}/versions`, {
      definition: caseTypeDefinition({ sla_hours: 12 }),
    });

    await seedDatabase(db, { seed: 1, now: NOW });
    const txn = generateSeed({ seed: 1, now: NOW }).transactions[0]!;
    await db.insert(disputes).values({
      id: 'dsp_pin',
      transactionId: txn.id,
      customerId: txn.customerId,
      reasonCode: 'duplicate',
      amountMinor: txn.amountMinor,
      status: 'investigating',
      slaDueAt: NOW + 1000,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const facts = { reference: 'ref_1' };
    const { resolved } = await resolveCaseTools(db, DEMO_SCOPE, Object.keys(pinned.toolVersions));
    const { provider } = createScriptedProvider([
      toolTurn([
        {
          name: 'submit_decision',
          arguments: {
            outcome: 'refund_customer',
            confidence: 0.9,
            risk_level: 'low',
            reasoning:
              'The payment check shows the payment failed, so the customer should receive their money back.',
            evidence: [{ tool_call_id: 'S1', claim: 'It failed.', path: 'status' }],
            customer_message:
              'Your payment did not complete and we are returning the money to you now.',
          },
        },
      ]),
    ]);
    const result = await runAgent({
      db,
      scope: DEMO_SCOPE,
      provider,
      caseId: 'dsp_pin',
      systemPrompt: composeSystemPrompt(pinned.definition, { maxSteps: 3 }),
      userMessage: composeUserMessage(pinned.definition, 'dsp_pin', facts),
      tools: createGatewayRuntime({
        gateway: { db, scope: DEMO_SCOPE, masterKey: undefined, now: () => NOW },
        tools: resolved,
        facts,
      }),
      decision: buildDecisionSpec(pinned.definition),
      config: { maxSteps: 3 },
      profile: { name: 'onprem', model: 'm' },
      caseTypeVersionId: pinned.caseTypeVersionId,
      pinnedToolVersions: pinned.toolVersions,
      now: () => NOW,
    });

    const row = await getInvestigationById(db, DEMO_SCOPE, result.investigationId);
    expect(row?.caseTypeVersionId).toBe(versionId);
    const toolVersions = JSON.parse(row!.pinnedToolVersionsJson!) as Record<string, string>;
    const latest = sqlite.prepare('select id from tool_versions where version = 2').get() as {
      id: string;
    };
    expect(toolVersions.check_payment).not.toBe(latest.id);
    const stored = sqlite
      .prepare('select version from tool_versions where id = ?')
      .get(toolVersions.check_payment) as { version: number };
    expect(stored.version).toBe(1);
    const stillV1 = sqlite
      .prepare('select version from case_type_versions where id = ?')
      .get(versionId) as { version: number };
    expect(stillV1.version).toBe(1);
  });

  it('refuses to pin when a tool is unavailable', async () => {
    await createTool();
    const { body } = await createCaseType();
    sqlite.prepare(`update tools set status = 'archived'`).run();
    await expect(
      pinCaseTypeForInvestigation({ db, scope: DEMO_SCOPE }, body.current.id),
    ).rejects.toMatchObject({ status: 409 });
  });
});
