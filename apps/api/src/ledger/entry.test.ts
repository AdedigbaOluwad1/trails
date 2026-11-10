import { LEDGER_KINDS } from '@trails/shared';
import { describe, expect, it } from 'vitest';
import { bytesToHex } from './bytes';
import { ZERO_HASH, sha256Hex } from './canonical';
import {
  ENTRY_HASH_FIELDS,
  LedgerEntryError,
  computeEntryHash,
  encodeEntry,
  type LedgerEntryFields,
} from './entry';

const INPUT_HASH = 'c96c6d5be8d08a12e7b5cdc1b207fa6b2430974c86803d8891675e76fd992c20';
const OUTPUT_HASH = 'e0ee8bb50685e05fa0f47ed04203ae953fdfd055f5bd2892ea186504254f8c3a';
const PAYLOAD_HASH = '239f59ed55e737c77147cf55ad0c1b030b6d7ee748a7426952f9b852d5a935e5';
const PREV_HASH = '84fd9bac333ad79154348296204fa7f8c537a96e08983e5f73b3f5aca8e8edf7';
const WS_PREV_HASH = 'b1bcb9a9ebd703f67a4638b0925db9d660a0e43d8317efed9ca0dc3d6a335547';
const EMPTY_OBJECT_HASH = '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a';

const entry: LedgerEntryFields = {
  encodingVersion: 1,
  workspaceId: 'ws_01',
  caseId: 'cas_01',
  investigationId: 'inv_01',
  seq: 4,
  wsSeq: 18204,
  createdAt: 1767225600000,
  kind: 'tool_result',
  tool: 'get_settlement',
  toolVersionId: 'tv_07',
  inputHash: INPUT_HASH,
  outputHash: OUTPUT_HASH,
  payloadHash: PAYLOAD_HASH,
  prevHash: PREV_HASH,
  wsPrevHash: WS_PREV_HASH,
};

function flipHexBit(hash: string): string {
  const first = (Number.parseInt(hash.charAt(0), 16) ^ 1).toString(16);
  return `${first}${hash.slice(1)}`;
}

function flipTextBit(text: string): string {
  const last = String.fromCharCode(text.charCodeAt(text.length - 1) ^ 1);
  return `${text.slice(0, -1)}${last}`;
}

const MUTATIONS: Record<(typeof ENTRY_HASH_FIELDS)[number], Partial<LedgerEntryFields>[]> = {
  encodingVersion: [],
  workspaceId: [{ workspaceId: flipTextBit(entry.workspaceId) }],
  caseId: [{ caseId: flipTextBit('cas_01') }],
  investigationId: [{ investigationId: flipTextBit('inv_01') }, { investigationId: null }],
  seq: [{ seq: 4 ^ 1 }],
  wsSeq: [{ wsSeq: 18204 ^ 1 }],
  createdAt: [{ createdAt: 1767225600000 + 1 }],
  kind: LEDGER_KINDS.filter((kind) => kind !== entry.kind).map((kind) => ({ kind })),
  tool: [{ tool: flipTextBit('get_settlement') }, { tool: null }],
  toolVersionId: [{ toolVersionId: flipTextBit('tv_07') }, { toolVersionId: null }],
  inputHash: [{ inputHash: flipHexBit(INPUT_HASH) }],
  outputHash: [{ outputHash: flipHexBit(OUTPUT_HASH) }],
  payloadHash: [{ payloadHash: flipHexBit(PAYLOAD_HASH) }],
  prevHash: [{ prevHash: flipHexBit(PREV_HASH) }],
  wsPrevHash: [{ wsPrevHash: flipHexBit(WS_PREV_HASH) }],
};

describe('encodeEntry', () => {
  it('writes every field under a fixed name with the encoding version and record type', () => {
    expect(encodeEntry(entry)).toBe(
      `{"case_id":"cas_01","created_at":1767225600000,"encoding_version":1,"input_hash":"${INPUT_HASH}","investigation_id":"inv_01","kind":"tool_result","output_hash":"${OUTPUT_HASH}","payload_hash":"${PAYLOAD_HASH}","prev_hash":"${PREV_HASH}","record":"trails.ledger.entry","seq":4,"tool":"get_settlement","tool_version_id":"tv_07","workspace_id":"ws_01","ws_prev_hash":"${WS_PREV_HASH}","ws_seq":18204}`,
    );
  });

  it('covers every hashed field', () => {
    const encoded = JSON.parse(encodeEntry(entry)) as Record<string, unknown>;
    expect(Object.keys(encoded)).toHaveLength(ENTRY_HASH_FIELDS.length + 1);
    expect([...ENTRY_HASH_FIELDS].sort()).toEqual(Object.keys(entry).sort());
  });
});

describe('computeEntryHash', () => {
  it('matches vectors computed outside this codebase', async () => {
    expect(await computeEntryHash(entry)).toBe(
      '22d91a32a515e7d85b4864e41204ea6583b12c23b4dac0138b0673a395c4a5ad',
    );
    expect(
      await computeEntryHash({
        encodingVersion: 1,
        workspaceId: 'ws_01',
        caseId: null,
        investigationId: null,
        seq: null,
        wsSeq: 1,
        createdAt: 0,
        kind: 'config_change',
        tool: null,
        toolVersionId: null,
        inputHash: EMPTY_OBJECT_HASH,
        outputHash: EMPTY_OBJECT_HASH,
        payloadHash: EMPTY_OBJECT_HASH,
        prevHash: ZERO_HASH,
        wsPrevHash: ZERO_HASH,
      }),
    ).toBe('7f69fdf1178c1ee73c2ce4a238a637f275c1aa7db651baca15d6b0a802aabfb0');
  });

  it('is stable for the same fields', async () => {
    expect(await computeEntryHash({ ...entry })).toBe(await computeEntryHash(entry));
  });

  it.each(ENTRY_HASH_FIELDS.filter((field) => field !== 'encodingVersion'))(
    'changes when one bit of %s changes',
    async (field) => {
      const original = await computeEntryHash(entry);
      const mutations = MUTATIONS[field];
      expect(mutations.length).toBeGreaterThan(0);
      for (const mutation of mutations) {
        expect(await computeEntryHash({ ...entry, ...mutation })).not.toBe(original);
      }
    },
  );

  it('changes when any single bit of the encoded entry changes', async () => {
    const bytes = new TextEncoder().encode(encodeEntry(entry));
    const original = await sha256Hex(bytes);
    const seen = new Set<string>([original]);
    for (let index = 0; index < bytes.length; index++) {
      const flipped = new Uint8Array(bytes);
      flipped[index] = (flipped[index] ?? 0) ^ (1 << (index % 8));
      seen.add(await sha256Hex(flipped));
    }
    expect(seen.size).toBe(bytes.length + 1);
    expect(bytesToHex(bytes).length).toBe(bytes.length * 2);
  });

  it('does not let a value move between fields unnoticed', async () => {
    const original = await computeEntryHash(entry);
    expect(
      await computeEntryHash({ ...entry, inputHash: OUTPUT_HASH, outputHash: INPUT_HASH }),
    ).not.toBe(original);
    expect(
      await computeEntryHash({ ...entry, prevHash: WS_PREV_HASH, wsPrevHash: PREV_HASH }),
    ).not.toBe(original);
    expect(await computeEntryHash({ ...entry, seq: 18204, wsSeq: 18204 })).not.toBe(original);
  });
});

describe('entry validation', () => {
  const invalid: [string, Partial<LedgerEntryFields>][] = [
    ['encodingVersion', { encodingVersion: 2 }],
    ['encodingVersion', { encodingVersion: 0 }],
    ['workspaceId', { workspaceId: '' }],
    ['wsSeq', { wsSeq: 0 }],
    ['wsSeq', { wsSeq: 1.5 }],
    ['seq', { seq: 0 }],
    ['seq', { seq: null }],
    ['seq', { caseId: null, prevHash: ZERO_HASH }],
    ['prevHash', { caseId: null, seq: null }],
    ['createdAt', { createdAt: -1 }],
    ['createdAt', { createdAt: 1.5 }],
    ['kind', { kind: 'reversal' as LedgerEntryFields['kind'] }],
    ['tool', { tool: '' }],
    ['inputHash', { inputHash: INPUT_HASH.toUpperCase() }],
    ['outputHash', { outputHash: OUTPUT_HASH.slice(2) }],
    ['payloadHash', { payloadHash: 'not-a-hash' }],
    ['prevHash', { prevHash: '' }],
    ['wsPrevHash', { wsPrevHash: `${WS_PREV_HASH}00` }],
  ];

  it.each(invalid)('refuses a bad %s', async (field, change) => {
    const bad = { ...entry, ...change };
    expect(() => encodeEntry(bad)).toThrow(LedgerEntryError);
    expect(() => encodeEntry(bad)).toThrow(new RegExp(`^${field}:`));
    await expect((async () => computeEntryHash(bad))()).rejects.toThrow(LedgerEntryError);
  });

  it('accepts a workspace-only entry', () => {
    expect(() =>
      encodeEntry({
        ...entry,
        caseId: null,
        seq: null,
        investigationId: null,
        prevHash: ZERO_HASH,
      }),
    ).not.toThrow();
  });
});
