import { scopeFor } from '../apps/api/src/db/scope';
import { listBlocks } from '../apps/api/src/db/repos/ledger';
import { webhookEndpoints } from '../apps/api/src/db/schema';
import { deriveWorkspaceKey, sealSecret, secretContext } from '../apps/api/src/security/secrets';
import { compareWithAnchors, sendWebhookAnchors } from '../apps/api/src/ledger/anchors';
import { signerFromPrivateKey } from '../apps/api/src/ledger/keys';
import { verifyRange } from '../apps/api/src/ledger/range';
import { sealWorkspace } from '../apps/api/src/ledger/sealer';
import { generateSigningKey } from '../apps/api/src/ledger/signing';
import { appendEntry } from '../apps/api/src/ledger/writer';
import { createTestDb } from '../apps/api/src/test/db';
import { addWorkspace } from '../apps/api/src/test/fixtures';

const T0 = 1_760_000_000_000;
const scope = scopeFor('ws_demo_tamper');
const { db, sqlite } = createTestDb();
sqlite.pragma('foreign_keys = OFF');
addWorkspace(db, scope.workspaceId);

const say = (line: string) => process.stdout.write(`${line}\n`);

async function main() {
  const signer = await signerFromPrivateKey((await generateSigningKey()).privateKey);
  for (let i = 1; i <= 12; i++) {
    await appendEntry(
      db,
      scope,
      { kind: 'decision', caseId: `cas_${i % 3}`, output: { amount_minor: i * 10_000 } },
      { now: () => T0 + i * 1000 },
    );
  }
  await sealWorkspace(db, scope, {
    signer,
    now: () => T0 + 10 ** 7,
    maxEntries: 6,
    maxAgeMs: 1,
    anchorKinds: ['webhook'],
  });
  const master = 'demo-master-key-demo-master-key-demo';
  const sealed = await sealSecret(
    await deriveWorkspaceKey(master, scope.workspaceId),
    'whsec_demo',
    secretContext(scope.workspaceId, 'whk_anchor'),
  );
  await db.insert(webhookEndpoints).values({
    id: 'whk_anchor',
    workspaceId: scope.workspaceId,
    name: 'anchor',
    url: 'https://anchor.example/in',
    eventsJson: JSON.stringify(['ledger.sealed']),
    secretCiphertext: sealed.ciphertext,
    secretIv: sealed.iv,
    status: 'active',
    createdAt: T0,
    updatedAt: T0,
  });
  const anchored = new Map<string, string>();
  const receiver = (async (_url: string, init: RequestInit) => {
    const event = JSON.parse(String(init.body)).data;
    anchored.set(event.block_id, event.head_hash);
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  await sendWebhookAnchors({
    db,
    scope,
    masterKey: master,
    fetch: receiver,
    now: () => T0 + 10 ** 7,
  });
  const blocks = await listBlocks(db, scope);
  say(
    `Wrote 12 entries and sealed ${blocks.length} blocks. Each block hash was sent to the anchor.`,
  );

  const clean = await verifyRange(db, scope);
  say(
    `\n1. Verify the untouched ledger: ${clean.ok ? 'OK' : 'BROKEN'} (${clean.entriesChecked} entries)`,
  );

  const original = sqlite
    .prepare('select output_json from ledger_entries where ws_seq = 7')
    .get() as {
    output_json: string;
  };
  sqlite
    .prepare(`update ledger_entries set output_json = '{"amount_minor":1}' where ws_seq = 7`)
    .run();
  const edited = await verifyRange(db, scope);
  say(`\n2. Change the amount stored on entry 7, then verify again.`);
  say(`   Result: ${edited.ok ? 'OK' : 'BROKEN'}`);
  if (edited.firstBreak) {
    say(`   First broken entry: ${edited.firstBreak.wsSeq} (${edited.firstBreak.reason})`);
  }

  sqlite
    .prepare('update ledger_entries set output_json = ? where ws_seq = 7')
    .run(original.output_json);
  const first = blocks[0]!;
  sqlite
    .prepare(`update ledger_blocks set hash = 'ff' || substr(hash, 3) where id = ?`)
    .run(first.id);
  sqlite
    .prepare(
      `update ledger_anchors set head_hash = 'ff' || substr(head_hash, 3) where block_id = ?`,
    )
    .run(first.id);
  say(`\n3. Undo the edit, then rewrite block 1 and its local anchor record together.`);
  const local = await verifyRange(db, scope);
  say(`   The local check alone says: ${local.ok ? 'OK' : 'BROKEN'}`);
  const outside = await compareWithAnchors(
    db,
    scope,
    async (block) => anchored.get(block.id) ?? null,
  );
  say(`   Compared with the hashes the anchor endpoint received: ${outside.ok ? 'OK' : 'BROKEN'}`);
  for (const mismatch of outside.mismatches) {
    say(
      `   Block ${mismatch.blockNo} differs: anchor holds ${mismatch.expected?.slice(0, 16)}..., database has ${mismatch.actual.slice(0, 16)}...`,
    );
  }
}

void main();
