import { ROLE_PERMISSIONS } from '@trails/shared';
import { vi } from 'vitest';
import { ConfigService } from '../config/service';
import { DEMO_SCOPE } from '../db/scope';
import type { AppEnv } from '../env';
import { handleQueue } from '../queue/consumer';
import { INVESTIGATION_QUEUE } from '../queue/names';
import { seedDatabase } from '../seed';
import { getCaseTrace } from '../services/caseTrace';
import { getCaseView } from '../services/caseView';
import { createCase } from '../services/cases';
import { createConnection } from '../services/connections';
import { importPack } from '../services/packs';
import { createFakeKv, createFakeR2, createTestDb } from './db';
import { createScriptedProvider, stepIdsFrom, toolTurn } from './fakeProvider';

export const OPERATOR_HOST = 'api.operator.example';

export type OperatorApi = Record<string, Record<string, unknown> | null>;

export interface OperatorCase {
  pack: string;
  intake: Record<string, unknown>;
  api: OperatorApi;
  calls: { name: string; arguments?: Record<string, unknown> }[];
  outcome: string;
  cite: [tool: string, path: string][];
}

function operatorApi(api: OperatorApi): typeof fetch {
  return async (input, init) => {
    const path = new URL(new Request(input, init).url).pathname;
    const key = Object.keys(api).find((pattern) => new RegExp(`^${pattern}$`).test(path));
    const body = key === undefined ? undefined : api[key];
    if (!body) {
      return new Response(JSON.stringify({ error: { code: 'not_found' } }), { status: 404 });
    }
    return new Response(JSON.stringify({ data: body }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

export async function operatorWorkspace(now: number) {
  const { db, sqlite } = createTestDb();
  await seedDatabase(db, { seed: 1, now });
  const config = new ConfigService({
    db,
    scope: DEMO_SCOPE,
    kv: createFakeKv().kv,
    aiActiveProfileFallback: 'onprem',
    now: () => now,
  });
  await config.update(
    { 'policy.fx_rates': { USD: 150_000 }, 'policy.value_cap_minor': 100_000_000 },
    'test',
  );
  sqlite
    .prepare(`update workspaces set shadow_mode = 0, auto_execute_enabled = 1 where id = 'ws_demo'`)
    .run();
  await createConnection(
    { db, scope: DEMO_SCOPE, masterKey: undefined },
    {
      name: 'operator',
      base_url: `https://${OPERATOR_HOST}`,
      allowed_hosts: [OPERATOR_HOST],
      auth_type: 'none',
    },
  );
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  let runs = 0;
  async function run(input: OperatorCase) {
    await importPack(
      { db, scope: DEMO_SCOPE, actor: 'ops@operator.example', now: () => now },
      input.pack,
      { 'operator-api': 'operator' },
    );
    const made = await createCase(
      { db, scope: DEMO_SCOPE, now: () => now },
      { caseType: input.pack, intake: input.intake, idempotencyKey: `operator-${(runs += 1)}` },
    );
    const { provider } = createScriptedProvider([
      toolTurn(input.calls.map((call, i) => ({ id: `c${i}`, ...call }))),
      (request) => {
        const ids = stepIdsFrom(request);
        const idOf = (tool: string) => ids[input.calls.findIndex((c) => c.name === tool)]!;
        return toolTurn([
          {
            name: 'submit_decision',
            arguments: {
              outcome: input.outcome,
              confidence: 0.95,
              risk_level: 'low',
              reasoning: `The lookups show ${input.outcome.replaceAll('_', ' ')}, as cited in the evidence.`,
              evidence: input.cite.map(([tool, path]) => ({
                tool_call_id: idOf(tool),
                claim: `${tool} shows ${path}.`,
                path,
              })),
              customer_message: 'We have checked your transfer and will update you shortly.',
            },
          },
        ]);
      },
    ]);
    const noop = () => undefined;
    await handleQueue(
      {
        queue: INVESTIGATION_QUEUE,
        messages: [
          {
            id: 'm',
            timestamp: new Date(),
            body: { workspaceId: DEMO_SCOPE.workspaceId, caseId: made.id },
            attempts: 1,
            ack: noop,
            retry: noop,
          },
        ],
        ackAll: noop,
        retryAll: noop,
      } as unknown as MessageBatch<unknown>,
      {
        EVIDENCE: createFakeR2().bucket,
        AI_PROFILES: '[]',
        CACHE: createFakeKv().kv,
      } as unknown as AppEnv,
      {
        db,
        config,
        now: () => now,
        fetch: operatorApi(input.api),
        getProvider: async (name) => ({ profile: { name, model: 'scripted' }, provider }),
      },
    );
    const view = await getCaseView(db, DEMO_SCOPE, made.id, ROLE_PERMISSIONS.admin);
    if (view.view !== 'full') throw new Error('expected the full view');
    return { view, trace: await getCaseTrace(db, DEMO_SCOPE, made.id) };
  }

  return { db, run };
}
