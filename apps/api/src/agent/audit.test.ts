import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../test/db';
import { addDispute, addInvestigation, addTransaction, seedBase } from '../test/fixtures';
import {
  GENESIS_HASH,
  appendStep,
  canonicalJson,
  computeStepHash,
  limitForStorage,
  sha256Hex,
  verifyChain,
} from './audit';

describe('canonicalJson', () => {
  it('sorts keys recursively and removes whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,{"x":2,"y":1}]},"b":1}',
    );
  });

  it('is independent of key insertion order', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it('drops undefined object values and handles primitives', () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson([undefined])).toBe('[null]');
    expect(canonicalJson('x')).toBe('"x"');
    expect(canonicalJson(undefined)).toBe('null');
    expect(canonicalJson(7)).toBe('7');
  });
});

describe('hashing', () => {
  it('matches the SHA-256 test vector', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('hashes prev_hash | seq | kind | tool | input | output', async () => {
    const hash = await computeStepHash({
      prevHash: GENESIS_HASH,
      seq: 1,
      kind: 'tool',
      toolName: 'get_transaction',
      input: { b: 1, a: 2 },
      output: { ok: true },
    });
    expect(hash).toBe(
      await sha256Hex(`${GENESIS_HASH}|1|tool|get_transaction|{"a":2,"b":1}|{"ok":true}`),
    );
    const noTool = await computeStepHash({
      prevHash: GENESIS_HASH,
      seq: 1,
      kind: 'system',
      toolName: null,
      input: {},
      output: {},
    });
    expect(noTool).toBe(await sha256Hex(`${GENESIS_HASH}|1|system||{}|{}`));
  });
});

describe('limitForStorage', () => {
  it('keeps small values and replaces oversized ones with a preview', () => {
    expect(limitForStorage({ a: 1 })).toEqual({ a: 1 });
    const big = limitForStorage({ blob: 'x'.repeat(10_000) }) as Record<string, unknown>;
    expect(big.truncated).toBe(true);
    expect(big.original_bytes).toBeGreaterThan(10_000);
    expect(String(big.preview).length).toBeLessThanOrEqual(2000);
  });

  it('keeps the ok flag of a tool result when it has to truncate', () => {
    const big = limitForStorage({ ok: true, data: { rows: 'x'.repeat(10_000) } }) as Record<
      string,
      unknown
    >;
    expect(big).toMatchObject({ ok: true, truncated: true });
    const failed = limitForStorage({ ok: false, error: 'e'.repeat(10_000) }) as Record<
      string,
      unknown
    >;
    expect(failed.ok).toBe(false);
    expect(limitForStorage({ blob: 'x'.repeat(10_000) })).not.toHaveProperty('ok');
  });
});

describe('audit chain', () => {
  let db: ReturnType<typeof createTestDb>['db'];
  let sqlite: ReturnType<typeof createTestDb>['sqlite'];

  async function buildChain(count: number, investigationId = 'inv_1') {
    for (let i = 1; i <= count; i++) {
      await appendStep(db, DEMO_SCOPE, {
        investigationId,
        kind: i === 1 ? 'system' : i % 2 === 0 ? 'model' : 'tool',
        toolName: i % 2 === 1 && i > 1 ? 'get_ledger_entries' : null,
        input: { n: i },
        output: { ok: true, data: { rows: [i] } },
        latencyMs: i * 10,
        now: 1_700_000_000_000 + i,
      });
    }
  }

  beforeEach(() => {
    ({ db, sqlite } = createTestDb());
    seedBase(db);
    addTransaction(db, 'txn_1');
    addDispute(db, 'dsp_1', 'txn_1');
    addInvestigation(db, 'inv_1', 'dsp_1');
    addInvestigation(db, 'inv_2', 'dsp_1', { attempt: 2 });
  });

  it('starts at seq 1 with the genesis hash and links each step to the previous hash', async () => {
    await buildChain(3);
    const rows = sqlite
      .prepare('select seq, prev_hash, hash from agent_steps order by seq')
      .all() as { seq: number; prev_hash: string; hash: string }[];
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(rows[0]!.prev_hash).toBe(GENESIS_HASH);
    expect(rows[1]!.prev_hash).toBe(rows[0]!.hash);
    expect(rows[2]!.prev_hash).toBe(rows[1]!.hash);
    expect(new Set(rows.map((r) => r.hash)).size).toBe(3);
  });

  it('returns the stored step with an stp_ id and canonical JSON', async () => {
    const step = await appendStep(db, DEMO_SCOPE, {
      investigationId: 'inv_1',
      kind: 'tool',
      toolName: 'get_transaction',
      input: { z: 1, a: 2 },
      output: { ok: true },
      latencyMs: 12.6,
    });
    expect(step.id).toMatch(/^stp_/);
    expect(step.inputJson).toBe('{"a":2,"z":1}');
    expect(step.latencyMs).toBe(13);
  });

  it('verifies a fresh chain, including an empty one', async () => {
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toEqual({ valid: true, checked: 0 });
    await buildChain(5);
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toEqual({ valid: true, checked: 5 });
  });

  it('keeps chains of different investigations independent', async () => {
    await buildChain(2, 'inv_1');
    await buildChain(3, 'inv_2');
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toEqual({ valid: true, checked: 2 });
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_2')).toEqual({ valid: true, checked: 3 });
    const first = sqlite
      .prepare(`select prev_hash from agent_steps where investigation_id = 'inv_2' and seq = 1`)
      .get() as { prev_hash: string };
    expect(first.prev_hash).toBe(GENESIS_HASH);
  });

  it('fails at the exact seq when a stored output is changed', async () => {
    await buildChain(5);
    sqlite
      .prepare(
        `update agent_steps set output_json = '{"ok":true,"data":{"rows":[999]}}' where seq = 3`,
      )
      .run();
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toEqual({
      valid: false,
      checked: 3,
      broken_at_seq: 3,
    });
  });

  it.each([
    ['input', `update agent_steps set input_json = '{"n":99}' where seq = 2`, 2],
    ['tool name', `update agent_steps set tool_name = 'get_transaction' where seq = 3`, 3],
    ['kind', `update agent_steps set kind = 'system' where seq = 4`, 4],
    ['stored hash', `update agent_steps set hash = '${'a'.repeat(64)}' where seq = 2`, 2],
    ['malformed JSON', `update agent_steps set output_json = 'not json' where seq = 5`, 5],
  ])('detects a changed %s', async (_label, statement, seq) => {
    await buildChain(5);
    sqlite.prepare(statement).run();
    const result = await verifyChain(db, DEMO_SCOPE, 'inv_1');
    expect(result.valid).toBe(false);
    expect(result.broken_at_seq).toBe(seq);
  });

  it('detects a rewritten step even when its hash was recomputed, at the next link', async () => {
    await buildChain(4);
    const forged = await computeStepHash({
      prevHash: (
        sqlite.prepare('select prev_hash from agent_steps where seq = 2').get() as {
          prev_hash: string;
        }
      ).prev_hash,
      seq: 2,
      kind: 'model',
      toolName: null,
      input: { n: 2 },
      output: { forged: true },
    });
    sqlite
      .prepare(`update agent_steps set output_json = '{"forged":true}', hash = ? where seq = 2`)
      .run(forged);
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toMatchObject({
      valid: false,
      broken_at_seq: 3,
    });
  });

  it('detects a missing step in the middle of the chain', async () => {
    await buildChain(4);
    sqlite.pragma('foreign_keys = OFF');
    sqlite.prepare('delete from agent_steps where seq = 2').run();
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toMatchObject({
      valid: false,
      broken_at_seq: 2,
    });
  });

  it('produces contiguous sequence numbers for concurrent appends', async () => {
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        appendStep(db, DEMO_SCOPE, {
          investigationId: 'inv_1',
          kind: 'tool',
          toolName: 'get_transaction',
          input: { i },
          output: { ok: true },
        }),
      ),
    );
    expect(new Set(results.map((r) => r.seq)).size).toBe(25);
    const seqs = (
      sqlite.prepare('select seq from agent_steps order by seq').all() as { seq: number }[]
    ).map((r) => r.seq);
    expect(seqs).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toEqual({ valid: true, checked: 25 });
  });

  it('truncates oversized outputs before hashing and storing, and still verifies', async () => {
    const step = await appendStep(db, DEMO_SCOPE, {
      investigationId: 'inv_1',
      kind: 'tool',
      toolName: 'get_customer_history',
      input: {},
      output: { rows: 'x'.repeat(20_000) },
    });
    expect(step.outputJson.length).toBeLessThan(4096);
    expect(JSON.parse(step.outputJson)).toMatchObject({ truncated: true });
    expect(await verifyChain(db, DEMO_SCOPE, 'inv_1')).toEqual({ valid: true, checked: 1 });
  });

  it('rethrows errors that are not sequence conflicts', async () => {
    await expect(
      appendStep(db, DEMO_SCOPE, {
        investigationId: 'inv_missing',
        kind: 'system',
        input: {},
        output: {},
      }),
    ).rejects.toThrow();
  });
});
