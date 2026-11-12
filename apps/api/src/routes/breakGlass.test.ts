import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { scopeFor } from '../db/scope';
import { listCaseEntries } from '../db/repos/ledger';
import { staff } from '../db/schema';
import type { AppEnv } from '../env';
import { createCase } from '../services/cases';
import { importPack } from '../services/packs';
import { generateSeed, seedDatabase } from '../seed';
import { createFakeKv, createTestDb } from '../test/db';

const OPERATOR = 'ops@trails.example';
const scope = scopeFor('ws_demo');
let db: ReturnType<typeof createTestDb>['db'];
let caseId: string;
let otherCaseId: string;
let intake: Record<string, unknown>;
const now = Date.now();

beforeEach(async () => {
  ({ db } = createTestDb());
  await seedDatabase(db, { seed: 1, now });
  await db.insert(staff).values({
    id: 'usr_ada',
    workspaceId: 'ws_demo',
    staffId: '810001',
    name: 'Ada',
    email: 'ada@bank.example',
    role: 'admin',
    status: 'active',
    createdAt: 1,
    lastSignInAt: now,
  });
  await importPack({ db, scope, actor: 'ada@bank.example' }, 'payment-not-credited', {});
  const data = generateSeed({ seed: 1, now });
  const demo = data.demoCases.find((c) => c.expectedClassifiedType === 'failed_transfer_debit')!;
  const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
  intake = {
    transaction_id: txn.id,
    customer_id: txn.customerId,
    amount_minor: txn.amountMinor,
    reason_code: 'failed_transfer',
  };
  caseId = (
    await createCase(
      { db, scope },
      { caseType: 'payment-not-credited', intake, idempotencyKey: 'bg-key-0001' },
    )
  ).id;
  otherCaseId = (
    await createCase(
      { db, scope },
      {
        caseType: 'payment-not-credited',
        intake,
        idempotencyKey: 'bg-key-0002',
        externalRef: 'other',
      },
    )
  ).id;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function call(
  method: string,
  path: string,
  as: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    AI_PROFILES: '[]',
    PLATFORM_OPERATORS: OPERATOR,
  } as unknown as AppEnv;
  return createApp({ db }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'content-type': 'application/json', 'x-dev-user': as, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());
const operator = (path: string) =>
  call('GET', path, OPERATOR, undefined, { 'x-platform-mfa': '000000' });

async function grant(minutes = 30) {
  const res = await call('POST', '/settings/break-glass', '810001', {
    operator_email: OPERATOR,
    case_ids: [caseId],
    reason: 'Investigating a stuck delivery for this bank',
    duration_minutes: minutes,
  });
  expect(res.status).toBe(201);
  return (await json(res)).id as string;
}

describe('break glass read counts', () => {
  it('counts each read on the grant list and shows zero before the first', async () => {
    const id = await grant();
    const before = await json(await call('GET', '/settings/break-glass', '810001'));
    expect(before.items.find((g: { id: string }) => g.id === id).reads).toBe(0);
    await operator(`/platform/break-glass/${id}/cases/${caseId}`);
    await operator(`/platform/break-glass/${id}/cases/${caseId}`);
    const other = await grant();
    const after = await json(await call('GET', '/settings/break-glass', '810001'));
    const reads = Object.fromEntries(
      after.items.map((g: { id: string; reads: number }) => [g.id, g.reads]),
    );
    expect(reads[id]).toBe(2);
    expect(reads[other]).toBe(0);
  });
});

describe('break glass reads', () => {
  it('lets the named operator read the named case and logs it to the tenant ledger', async () => {
    const id = await grant();
    const res = await operator(`/platform/break-glass/${id}/cases/${caseId}`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ grant_id: id, case_id: caseId, state: 'queued' });
    expect(body.intake.transaction_id).toBeTruthy();
    expect(body.masked_fields.length).toBeGreaterThan(0);
    for (const key of body.masked_fields as string[]) {
      if (typeof intake[key] === 'string' || typeof intake[key] === 'number') {
        expect(body.intake[key]).not.toBe(intake[key]);
        expect(String(body.intake[key])).toMatch(/^\*{4}/);
      }
    }
    const kinds = (await listCaseEntries(db, scope, caseId)).map((e) => e.kind);
    expect(kinds).toContain('break_glass_read');
  });

  it('refuses a case the grant does not name, and another operator', async () => {
    const id = await grant();
    expect((await operator(`/platform/break-glass/${id}/cases/${otherCaseId}`)).status).toBe(404);
    expect((await operator(`/platform/break-glass/bgg_missing/cases/${caseId}`)).status).toBe(404);
  });

  it('refuses a revoked grant and keeps tenant staff out of the platform route', async () => {
    const id = await grant();
    expect((await call('POST', `/settings/break-glass/${id}/revoke`, '810001')).status).toBe(200);
    expect((await operator(`/platform/break-glass/${id}/cases/${caseId}`)).status).toBe(409);
    expect(
      (await call('GET', `/platform/break-glass/${id}/cases/${caseId}`, '810001')).status,
    ).toBe(403);
  });

  it('stops working when the grant expires', async () => {
    const id = await grant(5);
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60_000);
    expect((await operator(`/platform/break-glass/${id}/cases/${caseId}`)).status).toBe(409);
    spy.mockRestore();
  });
});
