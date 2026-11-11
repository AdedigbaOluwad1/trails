import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dispositionFor } from '../agent/disputeFlow';
import { failedWithdrawalCaseType } from '../packs/failedWithdrawal';
import { DEMO_SCOPE } from '../db/scope';
import { getToolHealth, listToolChecks } from '../db/repos/toolHealth';
import type { AppEnv } from '../env';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import { configDefaults } from '../config/keys';
import { createConnection } from '../services/connections';
import { createTool, getToolDetail, listAllTools } from '../services/tools';
import { createTestDb } from '../test/db';
import { probeDueTools } from './probe';
import { runScheduledProbes } from './scheduled';
import {
  INITIAL_HEALTH,
  nextHealth,
  type CheckResult,
  type HealthSnapshot,
  type HealthState,
} from './state';

const pass: CheckResult = { ok: true, drift: false, slow: false };
const drift: CheckResult = { ok: true, drift: true, slow: false };
const slow: CheckResult = { ok: true, drift: false, slow: true };
const fail: CheckResult = { ok: false, drift: false, slow: false };

function run(start: HealthSnapshot, checks: CheckResult[]) {
  return checks.reduce(nextHealth, start);
}
const at = (state: HealthState, extra: Partial<HealthSnapshot> = {}): HealthSnapshot => ({
  state,
  consecutiveFailures: 0,
  consecutivePasses: 0,
  ...extra,
});

describe('health state machine', () => {
  it('unknown becomes green on the first clean pass', () => {
    expect(run(INITIAL_HEALTH, [pass]).state).toBe('green');
  });

  it('unknown becomes amber when the first call drifts or is slow', () => {
    expect(run(INITIAL_HEALTH, [drift]).state).toBe('amber');
    expect(run(INITIAL_HEALTH, [slow]).state).toBe('amber');
  });

  it('unknown stays unknown for two failures and goes red on the third', () => {
    expect(run(INITIAL_HEALTH, [fail, fail]).state).toBe('unknown');
    expect(run(INITIAL_HEALTH, [fail, fail, fail]).state).toBe('red');
  });

  it('green goes amber on drift or slowness', () => {
    expect(run(at('green'), [drift]).state).toBe('amber');
    expect(run(at('green'), [slow]).state).toBe('amber');
  });

  it('green goes red after three failures in a row, and a pass in between resets the count', () => {
    expect(run(at('green'), [fail, fail, fail]).state).toBe('red');
    expect(run(at('green'), [fail, fail, pass, fail, fail]).state).toBe('green');
  });

  it('amber needs three clean passes in a row to turn green', () => {
    expect(run(at('amber'), [pass, pass]).state).toBe('amber');
    expect(run(at('amber'), [pass, pass, pass]).state).toBe('green');
    expect(run(at('amber'), [pass, pass, drift, pass, pass]).state).toBe('amber');
    expect(run(at('amber'), [pass, pass, drift, pass, pass, pass]).state).toBe('green');
  });

  it('amber goes red after three failures in a row', () => {
    expect(run(at('amber'), [fail, fail, fail]).state).toBe('red');
    expect(run(at('amber'), [fail, fail, pass, fail]).state).toBe('amber');
  });

  it('red becomes amber on the first working call and green after three clean passes', () => {
    expect(run(at('red', { consecutiveFailures: 5 }), [pass]).state).toBe('amber');
    expect(run(at('red'), [drift]).state).toBe('amber');
    expect(run(at('red'), [pass, pass]).state).toBe('amber');
    expect(run(at('red'), [pass, pass, pass]).state).toBe('green');
    expect(run(at('red'), [pass, fail, pass, pass]).state).toBe('amber');
  });

  it('red stays red while failing', () => {
    expect(run(at('red', { consecutiveFailures: 3 }), [fail, fail]).state).toBe('red');
  });
});

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let clock: number;
let fetchFn: ReturnType<typeof vi.fn>;

const probeTool = (overrides: Record<string, unknown> = {}) => ({
  name: 'check_status',
  description: 'Checks a status by its reference.',
  connection: 'bank',
  request: { method: 'GET', path: '/status/{reference}' },
  inputs: { reference: { type: 'string', pattern: '[a-z0-9_]+' } },
  response: {
    example: { status: 'ok' },
    fields: [{ path: 'status', meaning: 'Status', enum: ['ok'] }],
  },
  limits: { timeout_ms: 4000, per_minute: 600 },
  health: { probe_input: { reference: 'probe_1' }, interval_seconds: 60 },
  ...overrides,
});

const deps = () => ({
  db,
  scope: DEMO_SCOPE,
  masterKey: undefined,
  fetch: fetchFn as unknown as typeof fetch,
  now: () => clock,
  sleep: async () => undefined,
});

async function setup(definition = probeTool()) {
  await createConnection(
    { db, scope: DEMO_SCOPE, masterKey: undefined },
    {
      name: 'bank',
      base_url: 'https://api.bank.example',
      allowed_hosts: ['api.bank.example'],
      auth_type: 'none',
    },
  );
  return createTool(
    { db, scope: DEMO_SCOPE, actor: 'ada@bank.example', now: () => clock },
    definition as never,
  );
}

const stateOf = async (toolId: string) => (await getToolHealth(db, DEMO_SCOPE, toolId))?.state;

beforeEach(() => {
  ({ db, sqlite } = createTestDb());
  clock = NOW;
  fetchFn = vi.fn(async () => new Response(JSON.stringify({ status: 'ok' })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('probes', () => {
  it('turns a tool green after a passing probe and stores the check', async () => {
    const tool = await setup();
    expect(await probeDueTools(deps())).toEqual({ probed: 1, skipped: 0 });
    expect(await stateOf(tool.id)).toBe('green');
    const checks = await listToolChecks(db, DEMO_SCOPE, tool.id);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ ok: true, drift: false, source: 'probe' });
    expect((fetchFn.mock.calls[0]![0] as URL).toString()).toBe(
      'https://api.bank.example/status/probe_1',
    );
  });

  it('only probes tools that are due and have a probe configured', async () => {
    const tool = await setup();
    await probeDueTools(deps());
    clock += 30_000;
    expect((await probeDueTools(deps())).probed).toBe(0);
    clock += 31_000;
    expect((await probeDueTools(deps())).probed).toBe(1);
    expect(await stateOf(tool.id)).toBe('green');

    await createTool(
      { db, scope: DEMO_SCOPE, actor: 'x' },
      probeTool({
        name: 'no_probe',
        health: undefined,
      }) as never,
    );
    clock += 400_000;
    expect((await probeDueTools(deps())).probed).toBe(1);
  });

  it('goes amber on drift, then red after three failures, then recovers', async () => {
    const tool = await setup();
    await probeDueTools(deps());
    expect(await stateOf(tool.id)).toBe('green');

    fetchFn.mockImplementation(async () => new Response(JSON.stringify({ other: 1 })));
    clock += 61_000;
    await probeDueTools(deps());
    expect(await stateOf(tool.id)).toBe('amber');
    const detail = await getToolDetail({ db, scope: DEMO_SCOPE, actor: 'x' }, tool.id);
    expect(detail.health).toMatchObject({ state: 'amber', drift: true });
    expect(detail.health.drift_detail).toContain('status: missing');

    fetchFn.mockImplementation(async () => new Response('down', { status: 500 }));
    for (let i = 0; i < 3; i++) {
      clock += 61_000;
      await probeDueTools(deps());
    }
    expect(await stateOf(tool.id)).toBe('red');

    fetchFn.mockImplementation(async () => new Response(JSON.stringify({ status: 'ok' })));
    clock += 61_000;
    await probeDueTools(deps());
    expect(await stateOf(tool.id)).toBe('amber');
    for (let i = 0; i < 2; i++) {
      clock += 61_000;
      await probeDueTools(deps());
    }
    expect(await stateOf(tool.id)).toBe('green');
  });

  it('goes amber when the call is slower than three quarters of the timeout', async () => {
    const tool = await setup();
    let t = clock;
    const slowDeps = { ...deps(), now: () => (t += 4000) };
    await probeDueTools(slowDeps);
    expect(await stateOf(tool.id)).toBe('amber');
  });

  it('keeps only the last 100 checks', async () => {
    const tool = await setup();
    for (let i = 0; i < 105; i++) {
      clock += 61_000;
      await probeDueTools(deps());
    }
    expect(await listToolChecks(db, DEMO_SCOPE, tool.id, 500)).toHaveLength(100);
  });

  it('is shown on the tool list', async () => {
    await setup();
    await probeDueTools(deps());
    const items = await listAllTools({ db, scope: DEMO_SCOPE, actor: 'x' });
    expect(items[0]?.health).toMatchObject({ state: 'green', consecutive_failures: 0 });
  });

  it('runs for every workspace from the scheduler', async () => {
    const tool = await setup();
    sqlite
      .prepare(
        `insert into workspaces (id, name, slug, created_at, updated_at) values ('ws_other', 'Other', 'other', 1, 1)`,
      )
      .run();
    const totals = await runScheduledProbes(
      { SECRETS_MASTER_KEY: undefined } as unknown as AppEnv,
      {
        db,
        fetch: fetchFn as unknown as typeof fetch,
        now: () => clock,
      },
    );
    expect(totals).toEqual({ workspaces: 2, probed: 1 });
    expect(await stateOf(tool.id)).toBe('green');
  });
});

describe('a red required tool blocks a decision', () => {
  const definition = caseTypeDefinitionSchema.parse(failedWithdrawalCaseType);
  const decision = {
    outcome: 'refund_duplicate',
    confidence: 0.99,
    risk_level: 'low' as const,
    fraud_suspected: false,
    reasoning: 'r'.repeat(60),
    evidence: [
      { tool_call_id: 'a', claim: 'x', path: 'p' },
      { tool_call_id: 'b', claim: 'y', path: 'p' },
    ],
    customer_message: 'm'.repeat(30),
  };
  const input = (health: 'green' | 'amber' | 'red') => ({
    definition,
    decision,
    evidence: { valid: true, problems: [], evidence: decision.evidence },
    steps: [],
    facts: { amount_minor: 1000 },
    values: configDefaults('onprem'),
    requiredTools: [{ name: 'get_ledger_entries', health }],
  });

  it('auto-resolves with green or amber tools and holds for review with a red one', () => {
    expect(dispositionFor(input('green')).disposition).toBe('auto_resolve');
    expect(dispositionFor(input('amber')).disposition).toBe('auto_resolve');
    const blocked = dispositionFor(input('red'));
    expect(blocked.disposition).toBe('needs_review');
    expect(blocked.reasons).toContain('execution_blocked');
  });
});
