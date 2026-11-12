import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';
import { ConfigService } from './config/service';
import { compareWithAnchors } from './ledger/anchors';
import { runSealer } from './ledger/scheduled';
import { generateSigningKey } from './ledger/signing';
import { scopeFor } from './db/scope';
import { fixtureFetch } from './test/demoFetch';
import { staff } from './db/schema';
import type { AppEnv } from './env';
import { handleQueue, type ConsumerDeps } from './queue/consumer';
import { INVESTIGATION_QUEUE } from './queue/names';
import { generateSeed, seedDatabase } from './seed';
import { signBody } from './services/intakeEndpoints';
import { createFakeKv, createFakeR2, createTestDb } from './test/db';
import {
  createScriptedProvider,
  stepIdsFrom,
  toolTurn,
  type ScriptEntry,
} from './test/fakeProvider';

const NOW = Date.UTC(2026, 9, 10, 12);
const MASTER = 'm'.repeat(40);
const OPERATOR = 'ops@trails.example';
const SCRIPT = resolve(import.meta.dirname, '../../../scripts/verify-ledger.mjs');
const workDir = mkdtempSync(join(tmpdir(), 'trails-e2e-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let kv: ReturnType<typeof createFakeKv>['kv'];
let signingKey: Awaited<ReturnType<typeof generateSigningKey>>;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  await seedDatabase(db, { seed: 1, now: NOW });
  kv = createFakeKv().kv;
  signingKey = await generateSigningKey();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const json = async (res: Response) => JSON.parse(await res.text());

function script(): ScriptEntry[] {
  return [
    toolTurn([
      { id: 'a', name: 'get_ledger_entries', arguments: {} },
      { id: 'b', name: 'get_settlement_status', arguments: {} },
    ]),
    (request) => {
      const ids = stepIdsFrom(request);
      return toolTurn([
        {
          name: 'submit_decision',
          arguments: {
            outcome: 'reverse_debit',
            confidence: 0.96,
            risk_level: 'low',
            reasoning:
              'The debit has no matching credit and the settlement failed for the transfer.',
            evidence: [
              {
                tool_call_id: ids[0],
                claim: 'A debit exists.',
                path: 'summary.has_debit',
                quote: 'true',
              },
              { tool_call_id: ids[1], claim: 'Settlement did not complete.', path: 'status' },
            ],
            customer_message: 'Your transfer failed and we are returning the money to you now.',
          },
        },
      ]);
    },
  ];
}

describe('end to end', () => {
  it('runs from a new tenant to a proof that verifies offline', async () => {
    const anchors = new Map<string, string>();
    const outbound = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith('https://anchors.example')) {
        const event = JSON.parse(String(init?.body)).data;
        anchors.set(event.block_id, event.head_hash);
      }
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const gateway = ((url: string | URL | Request, init?: RequestInit) =>
      fixtureFetch(
        db,
        scopeFor(workspaceId),
        () => Date.now(),
        outbound,
      )(url, init)) as typeof fetch;

    const env = {
      AUTH_MODE: 'dev',
      CACHE: kv,
      EVIDENCE: createFakeR2().bucket,
      AI_PROFILES: '[]',
      SECRETS_MASTER_KEY: MASTER,
      PLATFORM_OPERATORS: OPERATOR,
      LEDGER_SIGNING_KEY: signingKey.privateKeyPkcs8,
      LEDGER_ANCHOR_KINDS: 'webhook',
    } as unknown as AppEnv;

    const queueDeps = (workspaceId: string): ConsumerDeps => {
      const { provider } = createScriptedProvider(script());
      return {
        db,
        config: new ConfigService({
          db,
          scope: scopeFor(workspaceId),
          kv,
          aiActiveProfileFallback: 'onprem',
          now: () => Date.now(),
        }),
        now: () => Date.now(),
        fetch: gateway,
        getProvider: async (name) => ({ profile: { name, model: 'scripted' }, provider }),
      };
    };

    let workspaceId = '';
    const app = createApp({
      db,
      fetch: gateway,
      enqueueCase: async (caseId) => {
        await handleQueue(
          {
            queue: INVESTIGATION_QUEUE,
            messages: [
              {
                id: 'm',
                timestamp: new Date(),
                body: { workspaceId, caseId },
                attempts: 1,
                ack: vi.fn(),
                retry: vi.fn(),
              },
            ],
            metadata: {},
            ackAll: vi.fn(),
            retryAll: vi.fn(),
          } as unknown as MessageBatch<unknown>,
          env,
          queueDeps(workspaceId),
        );
      },
    });
    const call = (
      method: string,
      path: string,
      as: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ) =>
      app.request(
        `/api/v1${path}`,
        {
          method,
          headers: { 'content-type': 'application/json', 'x-dev-user': as, ...headers },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        env,
      );

    const created = await call(
      'POST',
      '/platform/tenants',
      OPERATOR,
      {
        name: 'Acme Bank',
        slug: 'acme-bank',
        plan: 'pilot',
        region: 'ng',
        first_admin_email: 'founder@acme.example',
        first_admin_name: 'Funke Founder',
      },
      { 'x-platform-mfa': '000000' },
    );
    expect(created.status).toBe(201);
    workspaceId = (await json(created)).id ?? (await json(created)).workspace_id;
    expect(workspaceId).toMatch(/^ws_/);

    const ADMIN = 'founder@acme.example';
    const session = await json(await call('GET', '/session', ADMIN));
    expect(session.workspace.id).toBe(workspaceId);

    await db.insert(staff).values({
      id: 'usr_analyst',
      workspaceId,
      staffId: '910001',
      name: 'Tunde Analyst',
      email: 'tunde@acme.example',
      role: 'analyst',
      status: 'active',
      createdAt: NOW,
      lastSignInAt: NOW,
    });
    const ANALYST = '910001';

    expect((await call('PATCH', '/settings/safety', ADMIN, { shadow_mode: false })).status).toBe(
      200,
    );
    expect(
      (
        await call('POST', '/connections', ADMIN, {
          name: 'demo-bank',
          base_url: 'https://demo-bank.example/v1',
          allowed_hosts: ['demo-bank.example'],
          auth_type: 'none',
        })
      ).status,
    ).toBe(201);
    expect((await call('POST', '/packs/payment-not-credited/import', ADMIN, {})).status).toBe(201);

    const hook = await call('POST', '/settings/webhooks', ADMIN, {
      name: 'core_banking',
      url: 'https://demo-bank.example/v1/actions',
      events: ['case.resolved'],
    });
    expect(hook.status).toBe(201);
    expect(
      (
        await call('POST', '/settings/webhooks', ADMIN, {
          name: 'anchor',
          url: 'https://anchors.example/in',
          events: ['ledger.sealed'],
        })
      ).status,
    ).toBe(201);

    const data = generateSeed({ seed: 1, now: NOW });
    const demo = data.demoCases.find((c) => c.expectedClassifiedType === 'failed_transfer_debit')!;
    const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
    const intakeEndpoint = await json(
      await call('POST', '/intake-endpoints', ADMIN, {
        name: 'provider',
        case_type: 'payment-not-credited',
        mapping: [
          { target: 'transaction_id', path: 'data.transaction' },
          { target: 'customer_id', path: 'data.customer' },
          { target: 'amount_minor', path: 'data.amount' },
          { target: 'reason_code', path: 'data.reason', default: 'failed_transfer' },
        ],
        idempotency_path: 'id',
      }),
    );
    const payload = JSON.stringify({
      id: 'evt_9001',
      data: { transaction: txn.id, customer: txn.customerId, amount: txn.amountMinor },
    });
    const ingested = await app.request(
      `/api/v1/intake/${intakeEndpoint.endpoint?.id ?? intakeEndpoint.id}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-trails-signature': await signBody(intakeEndpoint.signing_secret, payload),
        },
        body: payload,
      },
      env,
    );
    expect([200, 201, 202]).toContain(ingested.status);
    const caseId = (await json(ingested)).id ?? (await json(ingested)).case_id;

    const waiting = await json(await call('GET', `/cases/${caseId}`, ANALYST));
    expect(waiting).toMatchObject({ view: 'full', state: 'awaiting_review' });
    expect(waiting.investigation).toMatchObject({
      disposition: 'auto_resolve',
      evidence_valid: true,
    });
    expect(waiting.actions).toHaveLength(1);
    expect(waiting.actions[0].state).toBe('awaiting_approval');

    const queue = await json(await call('GET', '/approvals', ANALYST));
    expect(queue.total).toBe(1);
    const approved = await call('POST', `/actions/${waiting.actions[0].id}/approve`, ANALYST, {});
    expect(approved.status).toBe(200);
    expect((await json(approved)).state).toBe('confirmed');

    const done = await json(await call('GET', `/cases/${caseId}`, ANALYST));
    expect(done).toMatchObject({ state: 'resolved', resolved_by: 'analyst' });

    const sealedAt = Date.now() + 86_400_000;
    const run = await runSealer(env, { db, now: () => sealedAt, fetch: outbound });
    expect(run.blocks).toBeGreaterThan(0);

    const proofRes = await call('GET', `/cases/${caseId}/proof`, ANALYST);
    expect(proofRes.status).toBe(200);
    const bundle = await json(proofRes);
    const file = join(workDir, 'bundle.json');
    writeFileSync(file, JSON.stringify(bundle));
    const verified = spawnSync(process.execPath, [SCRIPT, file, '--json'], { encoding: 'utf8' });
    expect(verified.status).toBe(0);
    expect(JSON.parse(verified.stdout)).toMatchObject({ ok: true });

    const verify = await json(await call('GET', '/ledger/verify', ANALYST));
    expect(verify.ok).toBe(true);
    const match = await compareWithAnchors(
      db,
      scopeFor(workspaceId),
      async (b) => anchors.get(b.id) ?? null,
    );
    expect(match.ok).toBe(true);
    expect(match.checked).toBeGreaterThan(0);

    sqlite
      .prepare(
        `update ledger_entries set output_json = '{"tampered":true}' where workspace_id = ? and ws_seq = 2`,
      )
      .run(workspaceId);
    expect((await json(await call('GET', '/ledger/verify', ANALYST))).ok).toBe(false);
  });
});
