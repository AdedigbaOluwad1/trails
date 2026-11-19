import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_SCOPE } from '../db/scope';
import { disputes } from '../db/schema';
import { listSteps } from '../db/repos/steps';
import { verifyInvestigationChain as verifyChain } from '../ledger/investigation';
import { buildDecisionSpec } from '../agent/caseTypeDecision';
import { composeSystemPrompt, composeUserMessage } from '../agent/composer';
import { createGatewayRuntime, resolveCaseTools } from '../agent/gatewayRuntime';
import { runAgent } from '../agent/loop';
import { createDemoBank, createDemoFetch } from '../demoBank/app';
import { caseTypeDefinitionSchema, packSchema } from '../schemas/caseTypes';
import { generateSeed, seedDatabase } from '../seed';
import { createConnection } from '../services/connections';
import { importPack } from '../services/packs';
import { createTestDb } from '../test/db';
import { createScriptedProvider, stepIdsFrom, toolTurn } from '../test/fakeProvider';
import { PACKS } from './index';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
const deps = () => ({ db, scope: DEMO_SCOPE, actor: 'ada@bank.example', now: () => NOW });

beforeEach(async () => {
  ({ db } = createTestDb());
  await seedDatabase(db, { seed: 1, now: NOW });
});

async function investigate(
  packKey: string,
  expectedType: string,
  evidenceFor: (steps: Record<string, string>) => unknown[],
  outcome: string,
) {
  const data = generateSeed({ seed: 1, now: NOW });
  const demo = data.demoCases.find((c) => c.expectedClassifiedType === expectedType)!;
  const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
  await db.insert(disputes).values({
    id: 'dsp_pack',
    transactionId: txn.id,
    customerId: txn.customerId,
    reasonCode: demo.reasonCode,
    amountMinor: txn.amountMinor,
    status: 'investigating',
    slaDueAt: NOW + 1000,
    createdAt: NOW,
    updatedAt: NOW,
  });
  await importPack(deps(), packKey, {});
  const caseType = caseTypeDefinitionSchema.parse(PACKS.find((p) => p.key === packKey)!.case_type);
  const { resolved, missing } = await resolveCaseTools(
    db,
    DEMO_SCOPE,
    caseType.tools.map((t) => t.name),
  );
  expect(missing).toEqual([]);
  const bank = createDemoBank({ db, scope: DEMO_SCOPE, now: () => NOW });
  const fetchFn = createDemoFetch(bank, (async () => {
    throw new Error('should not leave the process');
  }) as unknown as typeof fetch);
  const facts = {
    transaction_id: txn.id,
    customer_id: txn.customerId,
    amount_minor: txn.amountMinor,
    reason_code: demo.reasonCode,
  };
  const runtime = createGatewayRuntime({
    gateway: { db, scope: DEMO_SCOPE, masterKey: undefined, fetch: fetchFn, now: () => NOW },
    tools: resolved,
    facts,
  });
  const calls = caseType.tools.map((t, i) => ({
    id: `c${i}`,
    name: t.name,
    arguments:
      t.name === 'find_related_transactions'
        ? { window_minutes: 30 }
        : t.name === 'get_merchant_info'
          ? { merchant_id: String(txn.merchantId ?? 'mch_none') }
          : {},
  }));
  const { provider } = createScriptedProvider([
    toolTurn(calls),
    (request) => {
      const ids = stepIdsFrom(request);
      const byTool = Object.fromEntries(calls.map((c, i) => [c.name, ids[i]!]));
      return toolTurn([
        {
          name: 'submit_decision',
          arguments: {
            outcome,
            confidence: 0.95,
            risk_level: 'low',
            reasoning: 'The tool results agree and point to this outcome for the customer case.',
            evidence: evidenceFor(byTool),
            customer_message: 'We have reviewed your dispute and are acting on it today.',
          },
        },
      ]);
    },
  ]);
  const result = await runAgent({
    db,
    scope: DEMO_SCOPE,
    provider,
    caseId: 'dsp_pack',
    systemPrompt: composeSystemPrompt(caseType, { maxSteps: 4 }),
    userMessage: composeUserMessage(caseType, 'dsp_pack', facts),
    tools: runtime,
    decision: buildDecisionSpec(caseType),
    config: { maxSteps: 4 },
    profile: { name: 'onprem', model: 'test-model' },
    now: () => NOW,
  });
  const steps = await listSteps(db, DEMO_SCOPE, result.investigationId);
  return { result, steps, caseType };
}

describe('every pack', () => {
  it('validates against the same schemas as hand-made case types', () => {
    expect(PACKS.map((p) => p.key)).toEqual([
      'failed-withdrawal',
      'payment-not-credited',
      'chargeback-response',
      'onchain-deposit',
      'onchain-withdrawal',
      'ledger-transfer',
      'issued-card-dispute',
    ]);
    for (const pack of PACKS) expect(() => packSchema.parse(pack)).not.toThrow();
  });

  it('imports cleanly together and stays idempotent', async () => {
    await createConnection(
      { db, scope: DEMO_SCOPE, masterKey: undefined },
      {
        name: 'operator',
        base_url: 'https://api.operator.example',
        allowed_hosts: ['api.operator.example'],
        auth_type: 'none',
      },
    );
    const map = { 'operator-api': 'operator' };
    const first = [];
    for (const pack of PACKS) first.push(await importPack(deps(), pack.key, map));
    for (const [i, pack] of PACKS.entries()) {
      const again = await importPack(deps(), pack.key, map);
      expect(again.case_type_version_id).toBe(first[i]!.case_type_version_id);
    }
  });
});

describe('payment-not-credited', () => {
  it('runs a seeded failed transfer against the demo bank', async () => {
    const { result, steps } = await investigate(
      'payment-not-credited',
      'failed_transfer_debit',
      (s) => [
        {
          tool_call_id: s.get_ledger_entries,
          claim: 'A debit exists for the transfer.',
          path: 'summary.has_debit',
          quote: 'true',
        },
        {
          tool_call_id: s.get_settlement_status,
          claim: 'The transfer did not settle.',
          path: 'status',
        },
      ],
      'reverse_debit',
    );
    expect(result.decision.outcome).toBe('reverse_debit');
    const tools = steps.filter((s) => s.kind === 'tool');
    expect(tools).toHaveLength(5);
    expect(tools.every((s) => JSON.parse(s.outputJson).ok === true)).toBe(true);
    expect(await verifyChain(db, DEMO_SCOPE, result.investigationId)).toMatchObject({
      valid: true,
    });
  });
});

describe('chargeback-response', () => {
  it('runs a seeded non-delivery case against the demo bank', async () => {
    const { result, steps } = await investigate(
      'chargeback-response',
      'merchant_non_delivery',
      (s) => [
        {
          tool_call_id: s.get_merchant_info,
          claim: 'The merchant is flagged.',
          path: 'flagged',
          quote: 'true',
        },
        {
          tool_call_id: s.get_transaction,
          claim: 'The payment settled.',
          path: 'status',
        },
      ],
      'accept_chargeback',
    );
    expect(result.decision.outcome).toBe('accept_chargeback');
    const tools = steps.filter((s) => s.kind === 'tool');
    expect(tools).toHaveLength(6);
    expect(tools.every((s) => JSON.parse(s.outputJson).ok === true)).toBe(true);
  });
});
