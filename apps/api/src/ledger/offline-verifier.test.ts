import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sealBlock } from './block';
import {
  buildProofBundle,
  toEntryRecord,
  type AnchorRecord,
  type EntryRecord,
  type ProofBundle,
  type StoredBlock,
  type StoredEntry,
} from './bundle';
import { ZERO_HASH } from './canonical';
import { chainEntry, type CaseHead, type EntryFacts, type WorkspaceHead } from './chain';
import {
  createRootKeyRecord,
  createRotationRecord,
  signerFromPrivateKey,
  verifyKeyChain,
  type Signer,
  type TrustedKey,
} from './keys';
import { generateSigningKey } from './signing';

const SCRIPT = resolve(import.meta.dirname, '../../../../scripts/verify-ledger.mjs');
const WORKSPACE = 'ws_01';
const CASE_A = 'cas_a';
const CASE_B = 'cas_b';
const T0 = 1767225600000;

interface Break {
  reason: string;
  detail: string;
  ws_seq: number | null;
  seq: number | null;
  entry_id: string | null;
  block_no: number | null;
  key_id: string | null;
}

interface Result {
  ok: boolean;
  entries_checked: number;
  sealed_entries: number;
  unsealed_entries: number;
  blocks_checked: number;
  anchors_checked: number;
  external_anchors_checked: number;
  external_anchors_not_in_bundle: number;
  root_key_id: string | null;
  first_break: Break | null;
}

type Verify = (
  bundle: unknown,
  options?: { rootKey?: string; anchors?: { block_no: number; hash: string }[] },
) => Promise<Result>;

let verifyBundle: Verify;
let dir: string;
let ledger: StoredEntry[];
let blocks: { block: StoredBlock; entryHashes: string[] }[];
let keys: TrustedKey[];
let anchors: AnchorRecord[];
let bundle: ProofBundle;
let bundleB: ProofBundle;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function flipHex(value: string): string {
  const first = (Number.parseInt(value.charAt(0), 16) ^ 1).toString(16);
  return `${first}${value.slice(1)}`;
}

function flipText(value: string): string {
  const last = String.fromCharCode(value.charCodeAt(value.length - 1) ^ 1);
  return `${value.slice(0, -1)}${last}`;
}

function flipField(value: unknown): unknown {
  if (typeof value === 'number') return value ^ 1 || value + 2;
  if (typeof value === 'string')
    return /^[0-9a-f]{64,}$/.test(value) ? flipHex(value) : flipText(value);
  return 'x';
}

function runCli(file: string, args: string[] = []): { status: number | null; stdout: string } {
  const run = spawnSync(process.execPath, [SCRIPT, file, ...args], { encoding: 'utf8' });
  return { status: run.status, stdout: `${run.stdout}${run.stderr}` };
}

function write(name: string, value: unknown): string {
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(value));
  return file;
}

async function buildLedger(): Promise<void> {
  const first = await generateSigningKey();
  const second = await generateSigningKey();
  const firstSigner: Signer = await signerFromPrivateKey(first.privateKey);
  const secondSigner: Signer = await signerFromPrivateKey(second.privateKey);
  const chain = await verifyKeyChain([
    await createRootKeyRecord(first.publicKey, T0),
    await createRotationRecord({
      previous: firstSigner,
      publicKey: second.publicKey,
      validFrom: T0 + 5000,
    }),
  ]);
  if (!chain.ok) throw new Error(chain.reason);
  keys = [...chain.keys.values()];

  ledger = [];
  const caseHeads = new Map<string, CaseHead>();
  let workspaceHead: WorkspaceHead | null = null;
  const append = async (facts: EntryFacts, now: number) => {
    const entry = await chainEntry({
      workspaceId: WORKSPACE,
      facts,
      caseHead: facts.caseId ? (caseHeads.get(facts.caseId) ?? null) : null,
      workspaceHead,
      now,
    });
    workspaceHead = { wsSeq: entry.wsSeq, hash: entry.hash, createdAt: entry.createdAt };
    if (entry.caseId && entry.seq) {
      caseHeads.set(entry.caseId, { seq: entry.seq, hash: entry.hash, createdAt: entry.createdAt });
    }
    ledger.push({ ...entry, id: `led_${entry.wsSeq}` });
  };
  const plan: [string | null, EntryFacts['kind']][] = [
    [null, 'config_change'],
    [CASE_A, 'system'],
    [CASE_B, 'system'],
    [CASE_A, 'tool_call'],
    [CASE_A, 'tool_result'],
    [CASE_B, 'tool_call'],
    [CASE_B, 'tool_result'],
    [CASE_A, 'decision'],
    [null, 'access'],
    [CASE_A, 'disposition'],
    [CASE_B, 'decision'],
    [CASE_A, 'action_transition'],
    [CASE_A, 'analyst_action'],
  ];
  for (const [index, [caseId, kind]] of plan.entries()) {
    await append(
      {
        caseId,
        investigationId: caseId ? `inv_${caseId}` : null,
        kind,
        tool: kind.startsWith('tool') ? 'get_settlement' : null,
        toolVersionId: kind.startsWith('tool') ? 'tv_07' : null,
        input: { step: index },
        output: { settled: false, amount_minor: 250000 + index },
        payload: { kind },
      },
      T0 + index * 100,
    );
  }

  const hashes = ledger.map((entry) => entry.hash);
  const one = await sealBlock({
    workspaceId: WORKSPACE,
    blockNo: 1,
    prevBlockHash: ZERO_HASH,
    firstWsSeq: 1,
    entryHashes: hashes.slice(0, 5),
    sealedAt: T0 + 1000,
    signer: firstSigner,
  });
  const two = await sealBlock({
    workspaceId: WORKSPACE,
    blockNo: 2,
    prevBlockHash: one.hash,
    firstWsSeq: 6,
    entryHashes: hashes.slice(5, 11),
    sealedAt: T0 + 6000,
    signer: secondSigner,
  });
  blocks = [
    { block: { ...one, id: 'blk_1' }, entryHashes: hashes.slice(0, 5) },
    { block: { ...two, id: 'blk_2' }, entryHashes: hashes.slice(5, 11) },
  ];
  anchors = blocks.map(({ block }, index) => ({
    id: `anc_${index + 1}`,
    block_id: block.id,
    kind: 'webhook',
    status: 'confirmed',
    attempt: 1,
    reference: null,
    head_hash: block.hash,
    detail: null,
    created_at: block.sealedAt + 10,
  }));
  const forCase = (caseId: string) =>
    buildProofBundle({
      workspaceId: WORKSPACE,
      caseId,
      generatedAt: T0 + 9000,
      caseEntries: ledger.filter((entry) => entry.caseId === caseId),
      blocks,
      keys,
      anchors,
    });
  bundle = await forCase(CASE_A);
  bundleB = await forCase(CASE_B);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'trails-verifier-'));
  const module = (await import(/* @vite-ignore */ pathToFileURL(SCRIPT).href)) as {
    verifyBundle: Verify;
  };
  verifyBundle = module.verifyBundle;
  await buildLedger();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the bundle under test', () => {
  it('covers two blocks, a key rotation and an unsealed tail', () => {
    expect(bundle.entries.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(bundle.entries.map((entry) => entry.ws_seq)).toEqual([2, 4, 5, 8, 10, 12, 13]);
    expect(bundle.blocks.map((block) => block.block_no)).toEqual([1, 2]);
    expect(bundle.proofs).toHaveLength(5);
    expect(bundle.unsealed_entries).toBe(2);
    expect(bundle.keys).toHaveLength(2);
    expect(new Set(bundle.blocks.map((block) => block.signing_key_id)).size).toBe(2);
    expect(JSON.stringify(bundle)).not.toMatch(/private|pkcs8|secret/i);
  });
});

describe('offline verifier, good bundles', () => {
  it('passes a good bundle from the command line with exit code 0', () => {
    const run = runCli(write('good.json', bundle));
    expect(run.stdout).toContain('VERIFIED');
    expect(run.stdout).toContain(`first signing key: ${bundle.keys[0]?.key_id}`);
    expect(run.status).toBe(0);
  });

  it('reports what it checked', async () => {
    expect(await verifyBundle(bundle)).toMatchObject({
      ok: true,
      entries_checked: 7,
      sealed_entries: 5,
      unsealed_entries: 2,
      blocks_checked: 2,
      anchors_checked: 2,
      root_key_id: bundle.keys[0]?.key_id,
      first_break: null,
    });
    expect(await verifyBundle(bundleB)).toMatchObject({ ok: true, entries_checked: 4 });
  });

  it('passes whatever order the lists are in', async () => {
    const shuffled = clone(bundle);
    shuffled.entries.reverse();
    shuffled.proofs.reverse();
    shuffled.blocks.reverse();
    shuffled.keys.reverse();
    expect((await verifyBundle(shuffled)).ok).toBe(true);
  });

  it('passes a case that has no sealed entry yet', async () => {
    const unsealed = await buildProofBundle({
      workspaceId: WORKSPACE,
      caseId: CASE_A,
      generatedAt: T0,
      caseEntries: ledger.filter((entry) => entry.caseId === CASE_A),
      blocks: [],
      keys: [],
    });
    expect(await verifyBundle(unsealed)).toMatchObject({
      ok: true,
      sealed_entries: 0,
      unsealed_entries: 7,
      root_key_id: null,
    });
  });
});

describe('offline verifier, tampered entries', () => {
  const FIELDS: (keyof EntryRecord)[] = [
    'workspace_id',
    'case_id',
    'investigation_id',
    'seq',
    'ws_seq',
    'kind',
    'tool',
    'tool_version_id',
    'created_at',
    'input_hash',
    'output_hash',
    'payload_hash',
    'prev_hash',
    'ws_prev_hash',
    'hash',
    'encoding_version',
  ];

  it('fails at the entry when one bit of any stored field is flipped', async () => {
    for (const index of bundle.entries.keys()) {
      for (const field of FIELDS) {
        const tampered = clone(bundle);
        const entry = tampered.entries[index] as unknown as Record<string, unknown>;
        entry[field] = flipField(entry[field]);
        const result = await verifyBundle(tampered);
        expect(result.ok, `${field} of entry ${index + 1}`).toBe(false);
        const where = result.first_break?.seq ?? result.first_break?.ws_seq;
        expect(where, `${field} of entry ${index + 1}`).not.toBeNull();
      }
    }
  });

  it('names the reason and the entry for a flipped evidence hash', async () => {
    const tampered = clone(bundle);
    const entry = tampered.entries[2] as EntryRecord;
    entry.output_hash = flipHex(entry.output_hash);
    expect((await verifyBundle(tampered)).first_break).toMatchObject({
      reason: 'entry_hash_mismatch',
      seq: 3,
      ws_seq: 5,
      entry_id: 'led_5',
    });
  });

  it('fails from the command line with exit code 1 and prints the first break', () => {
    const tampered = clone(bundle);
    const entry = tampered.entries[3] as EntryRecord;
    entry.created_at += 1;
    const run = runCli(write('flipped.json', tampered));
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('FAILED');
    expect(run.stdout).toContain('reason: entry_hash_mismatch');
    expect(run.stdout).toContain('case entry: 4');
    const json = JSON.parse(runCli(write('flipped.json', tampered), ['--json']).stdout) as Result;
    expect(json.first_break?.seq).toBe(4);
  });

  it('fails when an entry is rewritten and its own hash recomputed', async () => {
    const rewritten = await chainEntry({
      workspaceId: WORKSPACE,
      facts: {
        caseId: CASE_A,
        investigationId: 'inv_cas_a',
        kind: 'decision',
        output: { forged: 1 },
      },
      caseHead: { seq: 3, hash: (bundle.entries[2] as EntryRecord).hash, createdAt: T0 + 400 },
      workspaceHead: { wsSeq: 7, hash: (ledger[6] as StoredEntry).hash, createdAt: T0 + 600 },
      now: T0 + 700,
    });
    const tampered = clone(bundle);
    tampered.entries[3] = toEntryRecord({ ...rewritten, id: 'led_8' });
    expect(tampered.entries[3]?.hash).not.toBe(bundle.entries[3]?.hash);
    const result = await verifyBundle(tampered);
    expect(result.first_break).toMatchObject({ reason: 'case_chain_broken', seq: 5 });
  });

  it('fails when any entry is removed', async () => {
    for (const index of bundle.entries.keys()) {
      const tampered = clone(bundle);
      const [removed] = tampered.entries.splice(index, 1);
      const result = await verifyBundle(tampered);
      expect(result.ok, `entry ${index + 1} removed`).toBe(false);
      if (index < bundle.entries.length - 1) {
        expect(result.first_break).toMatchObject({ reason: 'missing_entry', seq: index + 1 });
      }
      const withoutProof = clone(tampered);
      withoutProof.proofs = withoutProof.proofs.filter((proof) => proof.ws_seq !== removed?.ws_seq);
      if (index < bundle.entries.length - 2) {
        expect((await verifyBundle(withoutProof)).ok, `entry ${index + 1} and proof`).toBe(false);
      }
    }
  });

  it('reports a removed entry from the command line', () => {
    const tampered = clone(bundle);
    tampered.entries.splice(2, 1);
    const run = runCli(write('removed.json', tampered));
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('reason: missing_entry');
    expect(run.stdout).toContain('case entry: 3');
  });

  it('fails when an entry is swapped for one from another case', async () => {
    const swapped = clone(bundle);
    swapped.entries[1] = clone(bundleB.entries[1] as EntryRecord);
    expect((await verifyBundle(swapped)).first_break).toMatchObject({
      reason: 'foreign_entry',
      seq: 2,
    });

    const relabelled = clone(bundle);
    relabelled.entries[1] = { ...clone(bundleB.entries[1] as EntryRecord), case_id: CASE_A };
    expect((await verifyBundle(relabelled)).first_break).toMatchObject({
      reason: 'entry_hash_mismatch',
      seq: 2,
    });

    const wholeCase = { ...clone(bundle), case_id: CASE_B };
    expect((await verifyBundle(wholeCase)).first_break?.reason).toBe('foreign_entry');

    const run = runCli(write('swapped.json', swapped));
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('reason: foreign_entry');
  });

  it('fails when two entries change places or one is repeated', async () => {
    const reordered = clone(bundle);
    const a = reordered.entries[1] as EntryRecord;
    const b = reordered.entries[2] as EntryRecord;
    [a.seq, b.seq] = [b.seq, a.seq];
    expect((await verifyBundle(reordered)).ok).toBe(false);

    const repeated = clone(bundle);
    repeated.entries.splice(2, 0, clone(repeated.entries[1] as EntryRecord));
    expect((await verifyBundle(repeated)).first_break?.reason).toBe('case_chain_broken');
  });

  it('fails when a timestamp goes backwards along a consistent chain', async () => {
    const entries = ledger.filter((entry) => entry.caseId === CASE_A).slice(0, 2);
    const [first, second] = entries as [StoredEntry, StoredEntry];
    const { computeEntryHash } = await import('./entry');
    const backdated = { ...second, createdAt: first.createdAt - 1 };
    const forged = await buildProofBundle({
      workspaceId: WORKSPACE,
      caseId: CASE_A,
      generatedAt: T0,
      caseEntries: [first, { ...backdated, hash: await computeEntryHash(backdated) }],
      blocks: [],
      keys: [],
    });
    expect((await verifyBundle(forged)).first_break).toMatchObject({
      reason: 'timestamp_backwards',
      seq: 2,
    });
  });
});

describe('offline verifier, tampered blocks, proofs, keys and anchors', () => {
  it('fails when a block header, hash or signature is altered', async () => {
    const cases: [string, (b: ProofBundle) => void, string][] = [
      [
        'merkle_root',
        (b) => (b.blocks[0]!.merkle_root = flipHex(b.blocks[0]!.merkle_root)),
        'block_hash_mismatch',
      ],
      ['sealed_at', (b) => (b.blocks[1]!.sealed_at += 1), 'block_hash_mismatch'],
      ['last_ws_seq', (b) => (b.blocks[0]!.last_ws_seq += 1), 'block_hash_mismatch'],
      ['hash', (b) => (b.blocks[0]!.hash = flipHex(b.blocks[0]!.hash)), 'block_hash_mismatch'],
      [
        'signature',
        (b) => (b.blocks[1]!.signature = flipHex(b.blocks[1]!.signature)),
        'signature_invalid',
      ],
      [
        'signing_key_id',
        (b) => (b.blocks[1]!.signing_key_id = b.blocks[0]!.signing_key_id),
        'signature_invalid',
      ],
      [
        'signing_algorithm',
        (b) => (b.blocks[0]!.signing_algorithm = 'ECDSA-P256'),
        'signature_invalid',
      ],
      [
        'prev_block_hash',
        (b) => (b.blocks[1]!.prev_block_hash = flipHex(b.blocks[1]!.prev_block_hash)),
        'block_hash_mismatch',
      ],
    ];
    for (const [name, tamper, reason] of cases) {
      const tampered = clone(bundle);
      tamper(tampered);
      expect((await verifyBundle(tampered)).first_break?.reason, name).toBe(reason);
    }
  });

  it('fails when a block is re-sealed with a key outside the chain', async () => {
    const outsider = await generateSigningKey();
    const signer = await signerFromPrivateKey(outsider.privateKey);
    const source = blocks[0]!;
    const resealed = await sealBlock({
      workspaceId: WORKSPACE,
      blockNo: 1,
      prevBlockHash: ZERO_HASH,
      firstWsSeq: 1,
      entryHashes: source.entryHashes,
      sealedAt: source.block.sealedAt,
      signer,
    });
    const tampered = clone(bundle);
    tampered.blocks[0] = {
      ...tampered.blocks[0]!,
      signature: resealed.signature,
      signing_key_id: resealed.signingKeyId,
    };
    expect((await verifyBundle(tampered)).first_break).toMatchObject({
      reason: 'signature_invalid',
      block_no: 1,
    });
  });

  it('fails when the block chain does not link', async () => {
    const outsider = await generateSigningKey();
    const root = await createRootKeyRecord(outsider.publicKey, T0);
    const signer = await signerFromPrivateKey(outsider.privateKey);
    const hashes = ledger.map((entry) => entry.hash);
    const one = await sealBlock({
      workspaceId: WORKSPACE,
      blockNo: 1,
      prevBlockHash: ZERO_HASH,
      firstWsSeq: 1,
      entryHashes: hashes.slice(0, 5),
      sealedAt: T0 + 1000,
      signer,
    });
    const two = await sealBlock({
      workspaceId: WORKSPACE,
      blockNo: 2,
      prevBlockHash: flipHex(one.hash),
      firstWsSeq: 6,
      entryHashes: hashes.slice(5, 11),
      sealedAt: T0 + 6000,
      signer,
    });
    const chain = await verifyKeyChain([root]);
    if (!chain.ok) throw new Error(chain.reason);
    const forged = await buildProofBundle({
      workspaceId: WORKSPACE,
      caseId: CASE_A,
      generatedAt: T0,
      caseEntries: ledger.filter((entry) => entry.caseId === CASE_A),
      blocks: [
        { block: { ...one, id: 'blk_1' }, entryHashes: hashes.slice(0, 5) },
        { block: { ...two, id: 'blk_2' }, entryHashes: hashes.slice(5, 11) },
      ],
      keys: [...chain.keys.values()],
    });
    expect((await verifyBundle(forged)).first_break).toMatchObject({
      reason: 'block_link_broken',
      block_no: 2,
    });
  });

  it('fails when an inclusion proof is altered, moved or missing', async () => {
    const sibling = clone(bundle);
    const step = sibling.proofs[1]!.siblings[0]!;
    step.hash = flipHex(step.hash);
    expect((await verifyBundle(sibling)).first_break).toMatchObject({
      reason: 'merkle_root_mismatch',
      ws_seq: sibling.proofs[1]!.ws_seq,
    });

    const side = clone(bundle);
    const turned = side.proofs[1]!.siblings[0]!;
    turned.position = turned.position === 'left' ? 'right' : 'left';
    expect((await verifyBundle(side)).first_break?.reason).toBe('merkle_root_mismatch');

    const index = clone(bundle);
    index.proofs[0]!.leaf_index += 1;
    expect((await verifyBundle(index)).first_break?.reason).toBe('merkle_root_mismatch');

    const otherBlock = clone(bundle);
    otherBlock.proofs[0]!.block_id = 'blk_2';
    expect((await verifyBundle(otherBlock)).first_break?.reason).toBe('merkle_root_mismatch');

    const missing = clone(bundle);
    missing.proofs.splice(1, 1);
    expect((await verifyBundle(missing)).first_break).toMatchObject({ reason: 'missing_proof' });

    const orphan = clone(bundle);
    orphan.proofs.push({ ...clone(orphan.proofs[0]!), ws_seq: 3 });
    expect((await verifyBundle(orphan)).first_break?.reason).toBe('missing_entry');

    const count = { ...clone(bundle), unsealed_entries: 0 };
    expect((await verifyBundle(count)).first_break?.reason).toBe('bundle_malformed');
  });

  it('fails when the key chain is altered', async () => {
    const cases: [string, (b: ProofBundle) => void][] = [
      [
        'rotation signature',
        (b) => (b.keys[1]!.rotation_signature = flipHex(b.keys[1]!.rotation_signature!)),
      ],
      ['public key', (b) => (b.keys[0]!.public_key = flipHex(b.keys[0]!.public_key))],
      ['valid_from', (b) => (b.keys[1]!.valid_from -= 1)],
      ['key id', (b) => (b.keys[0]!.key_id = 'key_00000000000000000000000000000000')],
      ['missing first key', (b) => void b.keys.shift()],
      ['no keys', (b) => (b.keys = [])],
      ['algorithm', (b) => (b.keys[0]!.algorithm = 'ECDSA-P256')],
    ];
    for (const [name, tamper] of cases) {
      const tampered = clone(bundle);
      tamper(tampered);
      expect((await verifyBundle(tampered)).first_break?.reason, name).toBe('key_chain_invalid');
    }
    const dropped = clone(bundle);
    dropped.keys.pop();
    expect((await verifyBundle(dropped)).first_break?.reason).toBe('signature_invalid');
  });

  it('pins the first key when asked', async () => {
    const rootKey = bundle.keys[0]!.key_id;
    expect((await verifyBundle(bundle, { rootKey })).ok).toBe(true);
    expect((await verifyBundle(bundle, { rootKey: 'key_other' })).first_break).toMatchObject({
      reason: 'key_chain_invalid',
      key_id: rootKey,
    });
    const file = write('good.json', bundle);
    expect(runCli(file, ['--root-key', rootKey]).status).toBe(0);
    expect(runCli(file, ['--root-key', 'key_other']).status).toBe(1);
  });

  it('catches a full rewrite by comparing with heads the auditor holds', async () => {
    const held = bundle.blocks.map((block) => ({ block_no: block.block_no, hash: block.hash }));
    expect(
      await verifyBundle(bundle, { anchors: [...held, { block_no: 9, hash: ZERO_HASH }] }),
    ).toMatchObject({
      ok: true,
      external_anchors_checked: 2,
      external_anchors_not_in_bundle: 1,
    });
    const rewritten = held.map((head, index) =>
      index === 1 ? { ...head, hash: flipHex(head.hash) } : head,
    );
    expect((await verifyBundle(bundle, { anchors: rewritten })).first_break).toMatchObject({
      reason: 'anchor_mismatch',
      block_no: 2,
    });
    const anchorsFile = write('anchors.json', rewritten);
    const run = runCli(write('good.json', bundle), ['--anchors', anchorsFile]);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('reason: anchor_mismatch');
  });

  it('fails when a recorded anchor does not match its block', async () => {
    const tampered = clone(bundle);
    tampered.anchors[0]!.head_hash = flipHex(tampered.anchors[0]!.head_hash);
    expect((await verifyBundle(tampered)).first_break).toMatchObject({
      reason: 'anchor_mismatch',
      block_no: 1,
    });
  });
});

describe('offline verifier, malformed input', () => {
  it('rejects things that are not a bundle', async () => {
    for (const value of [
      null,
      [],
      'text',
      {},
      { ...clone(bundle), version: 2 },
      { ...clone(bundle), entries: {} },
    ]) {
      expect((await verifyBundle(value)).first_break?.reason).toBe('bundle_malformed');
    }
    const badEntry = clone(bundle);
    (badEntry.entries[0] as unknown as Record<string, unknown>).hash = 'abc';
    expect((await verifyBundle(badEntry)).first_break?.reason).toBe('bundle_malformed');
  });

  it('exits with code 2 when the file or the command is wrong', () => {
    expect(runCli(join(dir, 'absent.json')).status).toBe(2);
    const notJson = join(dir, 'not.json');
    writeFileSync(notJson, '{');
    expect(runCli(notJson).status).toBe(2);
    expect(runCli(write('good.json', bundle), ['--nope']).status).toBe(2);
    expect(runCli(write('good.json', bundle), ['--anchors', notJson]).status).toBe(2);
    expect(spawnSync(process.execPath, [SCRIPT]).status).toBe(2);
    expect(spawnSync(process.execPath, [SCRIPT, '--help']).status).toBe(0);
  });
});

describe('offline verifier, independence', () => {
  const source = readFileSync(SCRIPT, 'utf8');

  it('imports only Node built-ins and nothing from this repository', () => {
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]);
    expect(specifiers.sort()).toEqual(['node:crypto', 'node:fs', 'node:url', 'node:util']);
    expect(source).not.toMatch(/\bimport\s*\(/);
    expect(source).not.toMatch(/\brequire\s*\(/);
  });

  it('has no way to reach the network or run another program', () => {
    expect(source).not.toMatch(
      /\bfetch\s*\(|XMLHttpRequest|WebSocket|node:(http|https|net|tls|dgram|dns|child_process|worker_threads)/,
    );
    expect(source).not.toMatch(/https?:\/\//);
  });
});
