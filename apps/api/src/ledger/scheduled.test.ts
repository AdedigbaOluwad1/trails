import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scopeFor } from '../db/scope';
import { listBlocks } from '../db/repos/ledger';
import { createTestDb } from '../test/db';
import { T0, addWorkspace } from '../test/fixtures';
import type { AppEnv } from '../env';
import { anchorKindsFrom, runSealer } from './scheduled';
import { generateSigningKey } from './signing';
import { appendEntry } from './writer';

let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let db: ReturnType<typeof createTestDb>['db'];

beforeEach(() => {
  ({ sqlite, db } = createTestDb());
  sqlite.pragma('foreign_keys = OFF');
  addWorkspace(db, 'ws_a');
  addWorkspace(db, 'ws_b');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('runSealer', () => {
  it('does nothing, and says so, without a signing key', async () => {
    await appendEntry(db, scopeFor('ws_a'), { kind: 'system' }, { now: () => T0 });
    const result = await runSealer({} as AppEnv, { db, now: () => T0 + 10 ** 9 });
    expect(result.skipped).toBe(true);
    expect(await listBlocks(db, scopeFor('ws_a'))).toEqual([]);
  });

  it('seals every workspace that has waiting entries and skips idle ones', async () => {
    const key = await generateSigningKey();
    await appendEntry(db, scopeFor('ws_a'), { kind: 'system' }, { now: () => T0 });
    const env = {
      LEDGER_SIGNING_KEY: key.privateKeyPkcs8,
      LEDGER_SEAL_MAX_AGE_SECONDS: '60',
    } as AppEnv;
    const result = await runSealer(env, { db, now: () => T0 + 61_000 });
    expect(result).toMatchObject({ workspaces: 3, blocks: 1, failed: 0 });
    expect(await listBlocks(db, scopeFor('ws_a'))).toHaveLength(1);
    expect(await listBlocks(db, scopeFor('ws_b'))).toHaveLength(0);
  });

  it('reads anchor kinds from the setting and ignores unknown ones', () => {
    expect(anchorKindsFrom('webhook, nonsense ,public_timestamp')).toEqual([
      'webhook',
      'public_timestamp',
    ]);
    expect(anchorKindsFrom(undefined)).toEqual([]);
  });
});
