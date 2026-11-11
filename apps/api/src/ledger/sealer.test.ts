import { beforeEach, describe, expect, it } from 'vitest';
import { scopeFor } from '../db/scope';
import { listBlocks, listAnchorsForBlocks, listEntriesFrom } from '../db/repos/ledger';
import { createTestDb } from '../test/db';
import { T0, addWorkspace } from '../test/fixtures';
import { verifyBlock, linksTo, type SealedBlock } from './block';
import { loadKeyRecords, LedgerKeyError } from './chainKeys';
import { merkleRoot } from './merkle';
import { signerFromPrivateKey, verifyKeyChain } from './keys';
import { generateSigningKey } from './signing';
import { sealWorkspace } from './sealer';
import { appendEntry } from './writer';

let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let db: ReturnType<typeof createTestDb>['db'];
const scope = scopeFor('ws_a');

async function newSigner() {
  const key = await generateSigningKey();
  return signerFromPrivateKey(key.privateKey);
}

async function add(count: number, at = T0) {
  for (let i = 0; i < count; i++) {
    await appendEntry(db, scope, { kind: 'system', payload: { i } }, { now: () => at + i });
  }
}

const toSealed = (row: Awaited<ReturnType<typeof listBlocks>>[number]): SealedBlock => row;

beforeEach(() => {
  ({ sqlite, db } = createTestDb());
  sqlite.pragma('foreign_keys = OFF');
  addWorkspace(db, 'ws_a');
});

describe('sealWorkspace', () => {
  it('seals nothing for an empty workspace, however long it waits', async () => {
    const signer = await newSigner();
    const result = await sealWorkspace(db, scope, { signer, now: () => T0 + 10 ** 9 });
    expect(result).toEqual({ sealed: [], pending: 0 });
    expect(await listBlocks(db, scope)).toEqual([]);
  });

  it('does not seal before either trigger', async () => {
    const signer = await newSigner();
    await add(3);
    const result = await sealWorkspace(db, scope, {
      signer,
      now: () => T0 + 1000,
      maxEntries: 10,
      maxAgeMs: 60_000,
    });
    expect(result.sealed).toEqual([]);
    expect(result.pending).toBe(3);
    expect(await listBlocks(db, scope)).toEqual([]);
  });

  it('seals when the entry count is reached', async () => {
    const signer = await newSigner();
    await add(5);
    const result = await sealWorkspace(db, scope, {
      signer,
      now: () => T0 + 100,
      maxEntries: 5,
      maxAgeMs: 10 ** 9,
    });
    expect(result.sealed).toHaveLength(1);
    expect(result.sealed[0]).toMatchObject({ blockNo: 1, trigger: 'entries' });
    const [block] = await listBlocks(db, scope);
    expect(block).toMatchObject({ firstWsSeq: 1, lastWsSeq: 5, entryCount: 5 });
  });

  it('seals when the oldest unsealed entry is old enough', async () => {
    const signer = await newSigner();
    await add(2);
    const result = await sealWorkspace(db, scope, {
      signer,
      now: () => T0 + 61_000,
      maxEntries: 100,
      maxAgeMs: 60_000,
    });
    expect(result.sealed[0]).toMatchObject({ trigger: 'age' });
    expect(result.pending).toBe(0);
  });

  it('never seals the same period twice and never seals an empty one after a block', async () => {
    const signer = await newSigner();
    await add(2);
    const options = { signer, now: () => T0 + 61_000, maxEntries: 100, maxAgeMs: 60_000 };
    await sealWorkspace(db, scope, options);
    const again = await sealWorkspace(db, scope, { ...options, now: () => T0 + 10 ** 9 });
    expect(again.sealed).toEqual([]);
    expect(await listBlocks(db, scope)).toHaveLength(1);
  });

  it('chains blocks and signs them with a key announced in the chain', async () => {
    const signer = await newSigner();
    await add(4);
    const options = { signer, maxEntries: 3, maxAgeMs: 60_000 };
    await sealWorkspace(db, scope, { ...options, now: () => T0 + 100 });
    await add(2, T0 + 200);
    await sealWorkspace(db, scope, { ...options, now: () => T0 + 100_000 });

    const blocks = (await listBlocks(db, scope)).map(toSealed);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    const chain = await verifyKeyChain(await loadKeyRecords(db, scope));
    expect(chain.ok).toBe(true);
    if (!chain.ok) return;
    for (const [i, block] of blocks.entries()) {
      expect(await verifyBlock(block, chain.keys)).toBeNull();
      const previous = blocks[i - 1];
      if (previous) expect(linksTo(block, previous)).toBe(true);
    }
    const covered = blocks.reduce((sum, b) => sum + b.entryCount, 0);
    const all = await listEntriesFrom(db, scope, 1, 1000);
    expect(covered).toBe(blocks[blocks.length - 1]!.lastWsSeq);
    expect(all.length).toBeGreaterThanOrEqual(covered);
  });

  it('commits to exactly the entries it covers', async () => {
    const signer = await newSigner();
    await add(4);
    await sealWorkspace(db, scope, { signer, now: () => T0 + 100, maxEntries: 4 });
    const [block] = await listBlocks(db, scope);
    const entries = await listEntriesFrom(db, scope, block!.firstWsSeq, block!.entryCount);
    expect(block!.merkleRoot).toBe(await merkleRoot(entries.map((e) => e.hash)));
  });

  it('announces the key as a config_change entry that is sealed with everything else', async () => {
    const signer = await newSigner();
    await add(2);
    await sealWorkspace(db, scope, { signer, now: () => T0 + 61_000, maxAgeMs: 60_000 });
    const entries = await listEntriesFrom(db, scope, 1, 10);
    expect(entries.map((e) => e.kind)).toEqual(['system', 'system', 'config_change']);
    const [block] = await listBlocks(db, scope);
    expect(block!.lastWsSeq).toBe(3);
    const records = await loadKeyRecords(db, scope);
    expect(records).toHaveLength(1);
    expect(records[0]!.keyId).toBe(signer.keyId);
  });

  it('rotates to a new key only when the previous key is supplied', async () => {
    const first = await newSigner();
    const second = await newSigner();
    await add(2);
    await sealWorkspace(db, scope, { signer: first, now: () => T0 + 61_000, maxAgeMs: 60_000 });
    await add(2, T0 + 70_000);
    await expect(
      sealWorkspace(db, scope, { signer: second, now: () => T0 + 140_000, maxAgeMs: 60_000 }),
    ).rejects.toBeInstanceOf(LedgerKeyError);
    expect(await listBlocks(db, scope)).toHaveLength(1);

    await sealWorkspace(db, scope, {
      signer: second,
      previousSigner: first,
      now: () => T0 + 140_000,
      maxAgeMs: 60_000,
    });
    const chain = await verifyKeyChain(await loadKeyRecords(db, scope));
    expect(chain.ok).toBe(true);
    if (!chain.ok) return;
    const blocks = (await listBlocks(db, scope)).map(toSealed);
    expect(blocks.map((b) => b.signingKeyId)).toEqual([first.keyId, second.keyId]);
    for (const block of blocks) expect(await verifyBlock(block, chain.keys)).toBeNull();
  });

  it('records a pending anchor for each configured kind', async () => {
    const signer = await newSigner();
    await add(2);
    const result = await sealWorkspace(db, scope, {
      signer,
      now: () => T0 + 61_000,
      maxAgeMs: 60_000,
      anchorKinds: ['webhook', 'write_once_storage'],
    });
    const anchors = await listAnchorsForBlocks(
      db,
      scope,
      result.sealed.map((s) => s.blockId),
    );
    expect(anchors.map((a) => [a.kind, a.status])).toEqual([
      ['webhook', 'pending'],
      ['write_once_storage', 'pending'],
    ]);
    const [block] = await listBlocks(db, scope);
    expect(anchors.every((a) => a.headHash === block!.hash)).toBe(true);
  });

  it('seals in several blocks when far more than one block is waiting', async () => {
    const signer = await newSigner();
    await add(7);
    const result = await sealWorkspace(db, scope, {
      signer,
      now: () => T0 + 100,
      maxEntries: 3,
      maxAgeMs: 10 ** 9,
    });
    expect(result.sealed.length).toBeGreaterThanOrEqual(2);
    expect(result.pending).toBeLessThan(3);
  });
});
