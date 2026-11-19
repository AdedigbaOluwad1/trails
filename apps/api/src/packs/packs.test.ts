import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_SCOPE } from '../db/scope';
import { getCaseTypeByKey } from '../db/repos/caseTypes';
import { getConnectionByName } from '../db/repos/connections';
import { listTools } from '../db/repos/tools';
import { createDemoBank, createDemoFetch, DEMO_BANK_HOST } from '../demoBank/app';
import { createGatewayRuntime, resolveCaseTools } from '../agent/gatewayRuntime';
import { callTool } from '../gateway/run';
import { generateSeed, seedDatabase } from '../seed';
import { createConnection } from '../services/connections';
import { importPack, listAllPacks } from '../services/packs';
import { getToolDetail } from '../services/tools';
import { createTestDb } from '../test/db';
import { failedWithdrawalCaseType, failedWithdrawalTools } from './failedWithdrawal';
import { PACKS } from './index';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
const deps = () => ({ db, scope: DEMO_SCOPE, actor: 'ada@bank.example', now: () => NOW });

beforeEach(async () => {
  ({ db } = createTestDb());
});

describe('importing the failed-withdrawal pack', () => {
  it('creates the demo connection, eight tools and the case type', async () => {
    const result = await importPack(deps(), 'failed-withdrawal', {});
    expect(result.tool_ids).toHaveLength(8);
    expect(result.missing_connections).toEqual([]);

    const tools = await listTools(db, DEMO_SCOPE);
    expect(tools.map((t) => t.name).sort()).toEqual(
      failedWithdrawalTools.map((t) => t.definition.name).sort(),
    );
    const connection = await getConnectionByName(db, DEMO_SCOPE, 'demo-bank');
    expect(connection).toMatchObject({
      authType: 'none',
      allowedHostsJson: JSON.stringify([DEMO_BANK_HOST]),
    });
    const caseType = await getCaseTypeByKey(db, DEMO_SCOPE, 'failed-withdrawal');
    expect(caseType?.currentVersionId).toBe(result.case_type_version_id);
  });

  it('is safe to import twice and adds no versions when nothing changed', async () => {
    const first = await importPack(deps(), 'failed-withdrawal', {});
    const second = await importPack(deps(), 'failed-withdrawal', {});
    expect(second.case_type_id).toBe(first.case_type_id);
    expect(second.case_type_version_id).toBe(first.case_type_version_id);
    expect((await getToolDetail(deps(), first.tool_ids[0]!)).versions).toHaveLength(1);
  });

  it('lists the pack and marks it imported', async () => {
    expect((await listAllPacks(deps()))[0]).toMatchObject({
      imported: false,
      tool_count: 8,
      connection_key: expect.any(String),
      probe_fields: [
        { name: 'transaction_id', type: 'string' },
        { name: 'customer_id', type: 'string' },
        { name: 'merchant_id', type: 'string' },
        { name: 'window_minutes', type: 'integer' },
      ],
    });
    await importPack(deps(), 'failed-withdrawal', {});
    expect((await listAllPacks(deps()))[0]?.imported).toBe(true);
  });

  it('does not create a connection on its own when provisioning is off', async () => {
    await expect(
      importPack({ ...deps(), provisionDemoConnection: false }, 'failed-withdrawal', {}),
    ).rejects.toMatchObject({ status: 409, details: { missing_connections: ['demo-bank'] } });
  });

  it('uses a mapped connection, and reports one that does not exist', async () => {
    await expect(
      importPack(deps(), 'failed-withdrawal', { 'demo-bank': 'my-bank' }),
    ).rejects.toMatchObject({ status: 409, details: { missing_connections: ['demo-bank'] } });

    await createConnection(
      { db, scope: DEMO_SCOPE, masterKey: undefined },
      {
        name: 'my-bank',
        base_url: 'https://api.mybank.example',
        allowed_hosts: ['api.mybank.example'],
        auth_type: 'none',
      },
    );
    const result = await importPack(deps(), 'failed-withdrawal', { 'demo-bank': 'my-bank' });
    expect(result.tool_ids).toHaveLength(8);
    const detail = await getToolDetail(deps(), result.tool_ids[0]!);
    expect(detail.current.definition.connection).toBe('my-bank');
  });

  it('answers 404 for an unknown pack', async () => {
    await expect(importPack(deps(), 'nope', {})).rejects.toMatchObject({ status: 404 });
  });

  it('declares inputs that the model supplies for only two tools', async () => {
    const supplied = failedWithdrawalTools
      .filter((t) =>
        Object.values(t.definition.inputs as Record<string, { bind?: unknown }>).some(
          (i) => !i.bind,
        ),
      )
      .map((t) => t.definition.name);
    expect(supplied.sort()).toEqual(['find_related_transactions', 'get_merchant_info']);
    expect(failedWithdrawalCaseType.tools).toHaveLength(8);
  });
});

describe('the demo bank behind the gateway', () => {
  it('answers all eight tools for a seeded dispute, with masking and scope', async () => {
    await seedDatabase(db, { seed: 1, now: NOW });
    const data = generateSeed({ seed: 1, now: NOW });
    const demo = data.demoCases.find((c) => c.expectedClassifiedType === 'duplicate_charge')!;
    const txn = data.transactions.find((t) => t.id === demo.transactionId)!;

    await importPack(deps(), 'failed-withdrawal', {});
    const bank = createDemoBank({ db, scope: DEMO_SCOPE, now: () => NOW });
    const fetchFn = createDemoFetch(bank, (async () => {
      throw new Error('should not leave the process');
    }) as unknown as typeof fetch);

    const { resolved, missing } = await resolveCaseTools(
      db,
      DEMO_SCOPE,
      failedWithdrawalTools.map((t) => t.definition.name),
    );
    expect(missing).toEqual([]);

    const facts = {
      transaction_id: txn.id,
      customer_id: txn.customerId,
      amount_minor: txn.amountMinor,
    };
    const runtime = createGatewayRuntime({
      gateway: { db, scope: DEMO_SCOPE, masterKey: undefined, fetch: fetchFn, now: () => NOW },
      tools: resolved,
      facts,
    });

    const outcomes: Record<string, { audit: { ok: boolean; output: Record<string, unknown> } }> =
      {};
    for (const def of runtime.defs) {
      const args =
        def.name === 'find_related_transactions'
          ? { window_minutes: 30 }
          : def.name === 'get_merchant_info'
            ? { merchant_id: String(txn.merchantId ?? 'mch_none') }
            : {};
      outcomes[def.name] = (await runtime.run({
        id: def.name,
        name: def.name,
        arguments: args,
      })) as never;
    }

    const transaction = outcomes.get_transaction!.audit;
    expect(transaction.ok).toBe(true);
    expect(transaction.output.transaction_id).toBe(txn.id);
    expect(transaction.output.amount_minor).toBe(txn.amountMinor);

    expect(outcomes.get_ledger_entries!.audit.ok).toBe(true);
    expect(outcomes.get_ledger_entries!.audit.output['entries[0].account_ref']).toMatch(
      /^\*{4}\d{4}$/,
    );

    for (const name of [
      'get_customer_profile',
      'get_customer_history',
      'get_settlement_status',
      'get_device_and_location',
      'find_related_transactions',
    ]) {
      expect(outcomes[name]!.audit.ok, name).toBe(true);
    }
    expect(outcomes.get_device_and_location!.audit.output).toHaveProperty('ip_country');
  });

  it('does not let a call read another customer or transaction', async () => {
    await seedDatabase(db, { seed: 1, now: NOW });
    const data = generateSeed({ seed: 1, now: NOW });
    const mine = data.transactions[0]!;
    const theirs = data.transactions.find((t) => t.customerId !== mine.customerId)!;
    await importPack(deps(), 'failed-withdrawal', {});
    const bank = createDemoBank({ db, scope: DEMO_SCOPE, now: () => NOW });
    const response = await bank.request(
      `/v1/transactions/${theirs.id}?customer_id=${mine.customerId}`,
    );
    expect(response.status).toBe(404);
    const profile = await bank.request(
      `/v1/customers/${theirs.customerId}/profile?customer_id=${mine.customerId}`,
    );
    expect(profile.status).toBe(404);
    const nothing = await bank.request(`/v1/transactions/${theirs.id}/ledger`);
    expect(nothing.status).toBe(404);
  });

  it('only intercepts the demo host', async () => {
    const bank = createDemoBank({ db, scope: DEMO_SCOPE });
    let called = '';
    const passthrough = (async (input: RequestInfo | URL) => {
      called = String(input);
      return new Response('ok');
    }) as typeof fetch;
    const fetchFn = createDemoFetch(bank, passthrough);
    await fetchFn('https://api.other.example/x');
    expect(called).toBe('https://api.other.example/x');
    const demo = await fetchFn(`https://${DEMO_BANK_HOST}/v1/transactions/none?customer_id=x`);
    expect(demo.status).toBe(404);
  });

  it('keeps callTool unaffected by unknown paths', async () => {
    await importPack(deps(), 'failed-withdrawal', {});
    const bank = createDemoBank({ db, scope: DEMO_SCOPE });
    const fetchFn = createDemoFetch(bank, fetch);
    const { resolved } = await resolveCaseTools(db, DEMO_SCOPE, ['get_transaction']);
    const record = await callTool(
      { db, scope: DEMO_SCOPE, masterKey: undefined, fetch: fetchFn, now: () => NOW },
      {
        tool: resolved[0]!.tool,
        version: resolved[0]!.version,
        connection: resolved[0]!.connection,
        modelArguments: {},
        facts: { transaction_id: 'txn_missing', customer_id: 'cus_missing' },
      },
    );
    expect(record.ok).toBe(false);
    expect(record.error?.code).toBe('not_found');
  });
});

describe('check values on imported tools', () => {
  it('adds a health check to a tool when the sample covers its inputs', async () => {
    await importPack(
      deps(),
      'failed-withdrawal',
      {},
      {
        transaction_id: 'txn_1',
        customer_id: 'cus_1',
      },
    );
    const tool = (await listTools(db, DEMO_SCOPE)).find((t) => t.name === 'get_settlement_status');
    const detail = await getToolDetail(deps(), tool!.id);
    expect(detail.current.definition.health?.probe_input).toEqual({
      transaction_id: 'txn_1',
      customer_id: 'cus_1',
    });
  });

  it('leaves a tool without a health check when values are missing', async () => {
    await importPack(deps(), 'failed-withdrawal', {});
    const tool = (await listTools(db, DEMO_SCOPE)).find((t) => t.name === 'get_settlement_status');
    const detail = await getToolDetail(deps(), tool!.id);
    expect(detail.current.definition.health).toBeUndefined();
  });
});

describe('shipped packs', () => {
  it('mark every outcome as adverse or not, explicitly', () => {
    for (const pack of PACKS) {
      for (const outcome of pack.case_type.outcomes) {
        expect(typeof (outcome as { adverse?: unknown }).adverse, outcome.key).toBe('boolean');
      }
    }
  });
});
