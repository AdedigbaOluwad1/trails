import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scopeFor } from '../db/scope';
import { ledgerEntries, webhookEndpoints } from '../db/schema';
import { listBlocks, listRecentAnchors } from '../db/repos/ledger';
import { deriveWorkspaceKey, sealSecret, secretContext } from '../security/secrets';
import { createTestDb } from '../test/db';
import { T0, addWorkspace } from '../test/fixtures';
import { compareWithAnchors, sendWebhookAnchors } from './anchors';
import { signerFromPrivateKey } from './keys';
import { sealWorkspace } from './sealer';
import { generateSigningKey } from './signing';
import { appendEntry } from './writer';

const MASTER = 'm'.repeat(40);
const scope = scopeFor('ws_a');
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

async function endpoint(events: string[]) {
  const key = await deriveWorkspaceKey(MASTER, 'ws_a');
  const sealed = await sealSecret(key, 'whsec_a', secretContext('ws_a', 'whk_a'));
  await db.insert(webhookEndpoints).values({
    id: 'whk_a',
    workspaceId: 'ws_a',
    name: 'anchor',
    url: 'https://anchor.example/in',
    eventsJson: JSON.stringify(events),
    secretCiphertext: sealed.ciphertext,
    secretIv: sealed.iv,
    status: 'active',
    createdAt: T0,
    updatedAt: T0,
  });
}

async function sealed() {
  const signer = await signerFromPrivateKey((await generateSigningKey()).privateKey);
  for (let i = 0; i < 4; i++) {
    await appendEntry(db, scope, { kind: 'system', payload: { i } }, { now: () => T0 + i });
  }
  await sealWorkspace(db, scope, {
    signer,
    now: () => T0 + 10 ** 7,
    maxEntries: 2,
    maxAgeMs: 1,
    anchorKinds: ['webhook'],
  });
}

beforeEach(() => {
  ({ db, sqlite } = createTestDb());
  sqlite.pragma('foreign_keys = OFF');
  addWorkspace(db, 'ws_a');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('webhook anchors', () => {
  it('sends each sealed block to the endpoint and records the attempt', async () => {
    await endpoint(['ledger.sealed']);
    await sealed();
    const received: Record<string, string> = {};
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const event = JSON.parse(String(init.body)).data;
      received[event.block_id] = event.head_hash;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const result = await sendWebhookAnchors({
      db,
      scope,
      masterKey: MASTER,
      fetch: fetchFn,
      now: () => T0 + 10 ** 7,
    });
    expect(result.sent).toBe(2);
    const anchors = await listRecentAnchors(db, scope, 20);
    expect(anchors.filter((a) => a.status === 'confirmed')).toHaveLength(2);
    const attempts = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.kind, 'anchor_attempt'));
    expect(attempts).toHaveLength(2);

    const again = await sendWebhookAnchors({
      db,
      scope,
      masterKey: MASTER,
      fetch: fetchFn,
      now: () => T0 + 10 ** 7,
    });
    expect(again.sent).toBe(0);
  });

  it('marks the anchor failed when nothing is subscribed', async () => {
    await sealed();
    await sendWebhookAnchors({
      db,
      scope,
      masterKey: MASTER,
      fetch: vi.fn() as never,
      now: () => T0 + 10 ** 7,
    });
    const anchors = await listRecentAnchors(db, scope, 20);
    expect(anchors.some((a) => a.status === 'failed' && a.detail === 'no_endpoint')).toBe(true);
  });

  it('catches a rewritten block against what the endpoint received', async () => {
    await endpoint(['ledger.sealed']);
    await sealed();
    const received = new Map<string, string>();
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const event = JSON.parse(String(init.body)).data;
      received.set(event.block_id, event.head_hash);
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    await sendWebhookAnchors({
      db,
      scope,
      masterKey: MASTER,
      fetch: fetchFn,
      now: () => T0 + 10 ** 7,
    });

    const source = async (block: { id: string }) => received.get(block.id) ?? null;
    expect(await compareWithAnchors(db, scope, source)).toMatchObject({ ok: true, checked: 2 });

    const [first] = await listBlocks(db, scope);
    sqlite
      .prepare(`update ledger_blocks set hash = 'ff' || substr(hash, 3) where id = ?`)
      .run(first!.id);
    sqlite
      .prepare(
        `update ledger_anchors set head_hash = 'ff' || substr(head_hash, 3) where block_id = ?`,
      )
      .run(first!.id);
    const broken = await compareWithAnchors(db, scope, source);
    expect(broken.ok).toBe(false);
    expect(broken.mismatches[0]).toMatchObject({ blockId: first!.id, blockNo: first!.blockNo });
  });
});
