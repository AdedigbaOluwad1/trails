import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../db/schema';
import { scopeFor } from '../db/scope';
import { ledgerEntries } from '../db/schema';
import { listCaseEntries, listInvestigationEntries } from '../db/repos/ledger';
import { createTestDb } from '../test/db';
import { T0, addWorkspace } from '../test/fixtures';
import { LedgerOrderError } from './chain';
import { ZERO_HASH, hashValue } from './canonical';
import { MAX_STORED_BYTES } from './storage';
import { checkEntryLink, checkStoredEntry } from './verify';
import { MAX_CLOCK_SKEW_MS, appendEntry } from './writer';

let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let db: ReturnType<typeof createTestDb>['db'];
const scope = scopeFor('ws_a');

function all(workspaceId = 'ws_a') {
  return db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.workspaceId, workspaceId))
    .orderBy(ledgerEntries.wsSeq)
    .all();
}

beforeEach(() => {
  ({ sqlite, db } = createTestDb());
  sqlite.pragma('foreign_keys = OFF');
  addWorkspace(db, 'ws_a');
  addWorkspace(db, 'ws_b');
});

describe('appendEntry', () => {
  it('chains the workspace from the zero hash with gap-free sequence numbers', async () => {
    await appendEntry(db, scope, { kind: 'system' }, { now: () => T0 });
    await appendEntry(db, scope, { kind: 'system' }, { now: () => T0 + 1 });
    const rows = all();
    expect(rows.map((r) => r.wsSeq)).toEqual([1, 2]);
    expect(rows[1]?.wsPrevHash).toBe(rows[0]?.hash);
    expect(rows[0]?.wsPrevHash).toBe(ZERO_HASH);
    for (const [i, row] of rows.entries()) {
      expect(await checkStoredEntry(row)).toBeNull();
      const previous = rows[i - 1];
      if (previous) expect(checkEntryLink(row, previous)).toBeNull();
    }
  });

  it('keeps a gap-free ordered chain under concurrent appends', async () => {
    let t = T0;
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        appendEntry(db, scope, { kind: 'system', payload: { i } }, { now: () => t++ }),
      ),
    );
    const rows = all();
    expect(rows.map((r) => r.wsSeq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    rows.forEach((row, i) => {
      const previous = rows[i - 1];
      if (previous) expect(checkEntryLink(row, previous)).toBeNull();
    });
  });

  it('chains each case separately inside the workspace chain', async () => {
    await appendEntry(db, scope, { kind: 'system', caseId: 'cas_1' }, { now: () => T0 });
    await appendEntry(db, scope, { kind: 'system', caseId: 'cas_2' }, { now: () => T0 + 1 });
    await appendEntry(db, scope, { kind: 'system', caseId: 'cas_1' }, { now: () => T0 + 2 });
    const one = await listCaseEntries(db, scope, 'cas_1');
    const two = await listCaseEntries(db, scope, 'cas_2');
    expect(one.map((r) => r.seq)).toEqual([1, 2]);
    expect(two.map((r) => r.seq)).toEqual([1]);
    expect(one[1]?.prevHash).toBe(one[0]?.hash);
    expect(all().map((r) => r.wsSeq)).toEqual([1, 2, 3]);
  });

  it('keeps workspaces independent', async () => {
    await appendEntry(db, scope, { kind: 'system' }, { now: () => T0 });
    await appendEntry(db, scopeFor('ws_b'), { kind: 'system' }, { now: () => T0 });
    expect(all('ws_b').map((r) => r.wsSeq)).toEqual([1]);
  });

  it('clamps a small backwards clock step to the previous timestamp', async () => {
    await appendEntry(db, scope, { kind: 'system' }, { now: () => T0 + 1000 });
    const row = await appendEntry(db, scope, { kind: 'system' }, { now: () => T0 + 1000 - 100 });
    expect(row.createdAt).toBe(T0 + 1000);
  });

  it('rejects a timestamp further back than the allowed skew', async () => {
    await appendEntry(db, scope, { kind: 'system' }, { now: () => T0 + 100_000 });
    await expect(
      appendEntry(
        db,
        scope,
        { kind: 'system' },
        { now: () => T0 + 100_000 - MAX_CLOCK_SKEW_MS - 1 },
      ),
    ).rejects.toBeInstanceOf(LedgerOrderError);
    expect(all()).toHaveLength(1);
  });

  it('stores truncated JSON but hashes the full value', async () => {
    const big = { text: 'x'.repeat(MAX_STORED_BYTES * 3) };
    const row = await appendEntry(
      db,
      scope,
      { kind: 'tool_result', output: big },
      { now: () => T0 },
    );
    expect(row.outputJson.length).toBeLessThan(MAX_STORED_BYTES * 2);
    expect(row.outputHash).toBe(await hashValue(big));
    expect(await checkStoredEntry(row)).toBeNull();
  });

  it('stores analyst action payloads as the entry input and keeps the hash valid', async () => {
    const payload = { action: 'override', actor: 'a@b.c', to: 'manual_review', reason: 'checked' };
    const row = await appendEntry(
      db,
      scope,
      { kind: 'analyst_action', payload },
      { now: () => T0 },
    );
    expect(JSON.parse(row.inputJson)).toEqual(payload);
    expect(row.inputHash).toBe(await hashValue(payload));
    expect(await checkStoredEntry(row)).toBeNull();
    const plain = await appendEntry(db, scope, { kind: 'system', payload }, { now: () => T0 + 1 });
    expect(plain.inputJson).toBe('{}');
  });

  it('lists investigation entries in order', async () => {
    await appendEntry(db, scope, { kind: 'system', investigationId: 'inv_1' }, { now: () => T0 });
    await appendEntry(
      db,
      scope,
      { kind: 'model', investigationId: 'inv_1' },
      { now: () => T0 + 1 },
    );
    const rows = await listInvestigationEntries(db, scope, 'inv_1');
    expect(rows.map((r) => r.kind)).toEqual(['system', 'model']);
  });

  it('recovers when another writer has moved the chain on since the cached heads', async () => {
    await appendEntry(db, scope, { kind: 'system', caseId: 'cas_1' }, { now: () => T0 });
    // Another isolate appends behind this one's back: same database, a separate handle.
    const other = drizzle(sqlite, { schema });
    await appendEntry(other, scope, { kind: 'system', caseId: 'cas_1' }, { now: () => T0 + 1 });
    const row = await appendEntry(
      db,
      scope,
      { kind: 'system', caseId: 'cas_1' },
      { now: () => T0 + 2 },
    );
    expect(row).toMatchObject({ wsSeq: 3, seq: 3 });
    const rows = all();
    expect(rows.map((r) => r.wsSeq)).toEqual([1, 2, 3]);
    rows.forEach((r, i) => {
      const previous = rows[i - 1];
      if (previous) expect(checkEntryLink(r, previous)).toBeNull();
    });
  });
});
