import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEMO_WORKSPACE_ID } from '@trails/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { scopeFor } from '../db/scope';
import type { AppEnv } from '../env';
import { signerFromPrivateKey } from '../ledger/keys';
import { sealWorkspace } from '../ledger/sealer';
import { generateSigningKey } from '../ledger/signing';
import { appendEntry } from '../ledger/writer';
import { createFakeKv, createTestDb } from '../test/db';
import type { AuthUser } from '../types';

const SCRIPT = resolve(import.meta.dirname, '../../../../scripts/verify-ledger.mjs');
const T0 = 1_760_000_000_000;
const scope = scopeFor(DEMO_WORKSPACE_ID);
const workDir = mkdtempSync(join(tmpdir(), 'trails-proof-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let kv: ReturnType<typeof createFakeKv>['kv'];
let signerKey: Awaited<ReturnType<typeof generateSigningKey>>;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  sqlite.pragma('foreign_keys = OFF');
  kv = createFakeKv().kv;
  signerKey = await generateSigningKey();
  for (const id of ['cas_1', 'cas_2']) {
    sqlite
      .prepare(
        `insert into cases (id, workspace_id, case_type_id, case_type_version_id, intake_json, due_at, created_at, updated_at)
         values (?, ?, 'ct', 'ctv', '{}', ?, ?, ?)`,
      )
      .run(id, DEMO_WORKSPACE_ID, T0, T0, T0);
  }
});

function get(path: string, devUser?: AuthUser) {
  const env = { AUTH_MODE: 'dev', CACHE: kv, AI_PROFILES: '[]' } as unknown as AppEnv;
  return createApp({ db, devUser }).request(`/api/v1${path}`, {}, env);
}
const json = async (res: Response) => JSON.parse(await res.text());

async function seed() {
  let t = T0;
  const add = (caseId: string | null, kind: 'system' | 'decision' | 'analyst_action' = 'system') =>
    appendEntry(
      db,
      scope,
      { kind, caseId, input: { n: t }, output: { secret_value: 'do-not-leak' } },
      { now: () => t++ },
    );
  await add('cas_1');
  await add('cas_2');
  await add('cas_1', 'decision');
  await add(null);
  await add('cas_1');
  await sealWorkspace(db, scope, {
    signer: await signerFromPrivateKey(signerKey.privateKey),
    now: () => t + 100_000,
    maxAgeMs: 1000,
  });
  t += 200_000;
  await add('cas_1', 'analyst_action'); // unsealed
}

function offline(bundle: unknown) {
  const file = join(workDir, `bundle-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(bundle));
  const run = spawnSync(process.execPath, [SCRIPT, file, '--json'], { encoding: 'utf8' });
  return { status: run.status, result: JSON.parse(run.stdout) };
}

describe('GET /cases/{id}/proof', () => {
  it('returns a bundle the offline verifier accepts, with the unsealed tail noted', async () => {
    await seed();
    const res = await get('/cases/cas_1/proof');
    expect(res.status).toBe(200);
    const bundle = await json(res);
    expect(bundle.case_id).toBe('cas_1');
    expect(bundle.entries.length).toBe(4);
    expect(bundle.unsealed_entries).toBe(1);
    expect(bundle.keys).toHaveLength(1);
    const run = offline(bundle);
    expect(run.status).toBe(0);
    expect(run.result).toMatchObject({ ok: true, unsealed_entries: 1 });
  });

  it('holds hashes and metadata only: no values and no private key', async () => {
    await seed();
    const text = await (await get('/cases/cas_1/proof')).text();
    expect(text).not.toContain('do-not-leak');
    expect(text).not.toContain(signerKey.privateKeyPkcs8);
    expect(text).not.toMatch(/input_json|output_json|private/i);
  });

  it('agrees with the offline verifier when an entry has been rewritten', async () => {
    await seed();
    sqlite.prepare('update ledger_entries set output_json = \'{"x":1}\' where ws_seq = 3').run();
    const server = await json(await get('/ledger/verify'));
    expect(server.ok).toBe(false);
    expect(server.first_break).toMatchObject({ ws_seq: 3, reason: 'entry_hash_mismatch' });
    // The bundle carries hashes only, so the rewrite shows in the server check. A rewritten hash
    // shows in both.
    sqlite.prepare('update ledger_entries set hash = ? where ws_seq = 3').run('0'.repeat(64));
    const bundle = await json(await get('/cases/cas_1/proof'));
    expect(offline(bundle).result.ok).toBe(false);
    expect((await json(await get('/ledger/verify'))).ok).toBe(false);
  });

  it('answers 404 for a case that does not exist', async () => {
    expect((await get('/cases/cas_nope/proof')).status).toBe(404);
  });

  it('needs the proof.download permission', async () => {
    await seed();
    const support: AuthUser = { email: 's@x.test', role: 'viewer' };
    expect((await get('/cases/cas_1/proof', support)).status).toBe(403);
  });
});

describe('GET /ledger/verify', () => {
  it('passes a clean ledger and counts what it checked', async () => {
    await seed();
    const body = await json(await get('/ledger/verify'));
    expect(body).toMatchObject({
      ok: true,
      entries_checked: 7,
      blocks_checked: 1,
      first_break: null,
      from_ws_seq: 1,
      to_ws_seq: 7,
    });
  });

  it('treats an empty ledger as valid', async () => {
    expect(await json(await get('/ledger/verify'))).toMatchObject({
      ok: true,
      entries_checked: 0,
      from_ws_seq: null,
    });
  });

  it('finds a removed entry', async () => {
    await seed();
    sqlite.prepare('delete from ledger_entries where ws_seq = 2').run();
    const body = await json(await get('/ledger/verify'));
    expect(body.ok).toBe(false);
    expect(['missing_entry', 'merkle_root_mismatch']).toContain(body.first_break.reason);
  });

  it('finds a changed block signature', async () => {
    await seed();
    sqlite
      .prepare(
        "update ledger_blocks set signature = replace(signature, substr(signature,1,2), 'ff')",
      )
      .run();
    const body = await json(await get('/ledger/verify'));
    expect(body.first_break).toMatchObject({ reason: 'signature_invalid' });
  });

  it('finds a block that no longer matches its entries', async () => {
    await seed();
    sqlite.prepare('update ledger_blocks set merkle_root = ?').run('a'.repeat(64));
    const body = await json(await get('/ledger/verify'));
    expect(body.ok).toBe(false);
  });

  it('finds an anchor recorded for another block hash', async () => {
    await seed();
    const block = sqlite.prepare('select id from ledger_blocks').get() as { id: string };
    sqlite
      .prepare(
        `insert into ledger_anchors (id, workspace_id, block_id, kind, status, attempt, head_hash, created_at)
         values ('anc_1', ?, ?, 'webhook', 'sent', 1, ?, ?)`,
      )
      .run(DEMO_WORKSPACE_ID, block.id, 'b'.repeat(64), T0);
    const body = await json(await get('/ledger/verify'));
    expect(body.first_break).toMatchObject({ reason: 'anchor_mismatch' });
  });

  it('restricts the check to a range and to a case', async () => {
    await seed();
    sqlite.prepare('update ledger_entries set output_json = \'{"x":1}\' where ws_seq = 5').run();
    expect((await json(await get('/ledger/verify?from_ws_seq=1&to_ws_seq=4'))).ok).toBe(true);
    const bad = await json(await get('/ledger/verify?case_id=cas_1'));
    expect(bad.first_break).toMatchObject({ ws_seq: 5 });
    expect((await json(await get('/ledger/verify?case_id=cas_2'))).ok).toBe(true);
  });

  it('needs the ledger.verify permission', async () => {
    const support: AuthUser = { email: 's@x.test', role: 'viewer' };
    expect((await get('/ledger/verify', support)).status).toBe(403);
  });
});

describe('ledger status, entries and blocks', () => {
  it('reports the head, the last block and what is unsealed, and remembers a full verification', async () => {
    await seed();
    const before = await json(await get('/ledger/status'));
    expect(before).toMatchObject({
      last_verified_at: null,
      unsealed_entries: 1,
      head_ws_seq: 7,
    });
    expect(before.last_block.block_no).toBe(1);
    await get('/ledger/verify');
    const after = await json(await get('/ledger/status'));
    expect(after.last_verification_ok).toBe(true);
    expect(typeof after.last_verified_at).toBe('number');
  });

  it('does not remember a partial verification as the last full one', async () => {
    await seed();
    await get('/ledger/verify?case_id=cas_1');
    expect((await json(await get('/ledger/status'))).last_verified_at).toBeNull();
  });

  it('lists entries newest first with filters, hashes and metadata only', async () => {
    await seed();
    const page = await json(await get('/ledger/entries?case_id=cas_1&page_size=2'));
    expect(page.total).toBe(4);
    expect(page.items.map((e: { ws_seq: number }) => e.ws_seq)).toEqual([7, 5]);
    expect(JSON.stringify(page)).not.toContain('do-not-leak');
    const decisions = await json(await get('/ledger/entries?kind=decision'));
    expect(decisions.total).toBe(1);
  });

  it('lists blocks newest first', async () => {
    await seed();
    const body = await json(await get('/ledger/blocks'));
    expect(body.items.map((b: { block_no: number }) => b.block_no)).toEqual([1]);
  });

  it('keeps support staff to their own status permission', async () => {
    const support: AuthUser = { email: 's@x.test', role: 'viewer' };
    expect((await get('/ledger/status', support)).status).toBe(403);
    expect((await get('/ledger/blocks', support)).status).toBe(403);
  });
});
