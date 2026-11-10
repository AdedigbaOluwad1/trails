import { describe, expect, it } from 'vitest';
import { hexToBytes } from './bytes';
import { ZERO_HASH, sha256Hex } from './canonical';
import {
  LedgerBlockError,
  computeBlockHash,
  encodeBlock,
  linksTo,
  sealBlock,
  verifyBlock,
  type BlockHeaderFields,
  type SealedBlock,
} from './block';
import {
  computeKeyId,
  computeKeyRecordHash,
  createRootKeyRecord,
  createRotationRecord,
  keyValidAt,
  signerFromPrivateKey,
  verifyKeyChain,
  type Signer,
  type SigningKeyRecord,
  type TrustedKey,
} from './keys';
import {
  SigningError,
  generateSigningKey,
  importPrivateKey,
  publicKeyOf,
  signBytes,
  signHash,
  verifyBytes,
  verifyHashSignature,
} from './signing';

const RFC8032_KEY_1 = {
  pkcs8: 'MC4CAQAwBQYDK2VwBCIEIJ1hsZ3v/VpguoRK9JLsLMREScVpezJpGXA7rAMcrn9g',
  publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
  message: '',
  signature:
    'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
};
const RFC8032_KEY_2 = {
  publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
  message: '72',
  signature:
    '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
};
const MERKLE_ROOT_7 = '74cc9f1255af84a096a55c400ea41321d1a354aab38ec0690045b79c6be6b458';
const T0 = 1767225600000;

const header: BlockHeaderFields = {
  encodingVersion: 1,
  workspaceId: 'ws_01',
  blockNo: 1,
  prevBlockHash: ZERO_HASH,
  firstWsSeq: 1,
  lastWsSeq: 7,
  merkleRoot: MERKLE_ROOT_7,
  sealedAt: T0,
};

function flipBit(hex: string, at = 0): string {
  const flipped = (Number.parseInt(hex.charAt(at), 16) ^ 1).toString(16);
  return `${hex.slice(0, at)}${flipped}${hex.slice(at + 1)}`;
}

async function entryHashes(count: number): Promise<string[]> {
  return Promise.all(Array.from({ length: count }, (_, index) => sha256Hex(`entry-${index + 1}`)));
}

async function newSigner(): Promise<{ signer: Signer; publicKey: string }> {
  const generated = await generateSigningKey();
  return {
    signer: await signerFromPrivateKey(generated.privateKey),
    publicKey: generated.publicKey,
  };
}

async function trusted(records: SigningKeyRecord[]): Promise<Map<string, TrustedKey>> {
  const chain = await verifyKeyChain(records);
  if (!chain.ok) throw new Error(`key chain failed: ${chain.reason}`);
  return chain.keys;
}

describe('Ed25519 signing', () => {
  it('matches RFC 8032 test vector 1 when signing', async () => {
    const privateKey = await importPrivateKey(RFC8032_KEY_1.pkcs8);
    expect(await publicKeyOf(privateKey)).toBe(RFC8032_KEY_1.publicKey);
    expect(await signBytes(privateKey, new Uint8Array())).toBe(RFC8032_KEY_1.signature);
  });

  it('verifies RFC 8032 test vectors 1 and 2', async () => {
    for (const vector of [RFC8032_KEY_1, RFC8032_KEY_2]) {
      expect(
        await verifyBytes(vector.publicKey, hexToBytes(vector.message), vector.signature),
      ).toBe(true);
    }
  });

  it('rejects a signature for another message, key or with one bit changed', async () => {
    const { publicKey, message, signature } = RFC8032_KEY_2;
    expect(await verifyBytes(publicKey, hexToBytes('73'), signature)).toBe(false);
    expect(await verifyBytes(RFC8032_KEY_1.publicKey, hexToBytes(message), signature)).toBe(false);
    for (const at of [0, 63, 64, 127]) {
      expect(await verifyBytes(publicKey, hexToBytes(message), flipBit(signature, at))).toBe(false);
    }
  });

  it('returns false for malformed keys and signatures', async () => {
    const { publicKey, signature } = RFC8032_KEY_1;
    expect(await verifyBytes('zz', new Uint8Array(), signature)).toBe(false);
    expect(await verifyBytes(publicKey.slice(2), new Uint8Array(), signature)).toBe(false);
    expect(await verifyBytes(publicKey, new Uint8Array(), signature.slice(2))).toBe(false);
    expect(await verifyBytes(publicKey, new Uint8Array(), '')).toBe(false);
    expect(await verifyHashSignature(publicKey, 'not-a-hash', signature)).toBe(false);
  });

  it('signs and verifies a digest with a generated key that survives export and import', async () => {
    const generated = await generateSigningKey();
    const digest = await sha256Hex('block');
    const signature = await signHash(generated.privateKey, digest);
    expect(await verifyHashSignature(generated.publicKey, digest, signature)).toBe(true);
    expect(await verifyHashSignature(generated.publicKey, flipBit(digest), signature)).toBe(false);
    const imported = await importPrivateKey(generated.privateKeyPkcs8);
    expect(await publicKeyOf(imported)).toBe(generated.publicKey);
    expect(await signHash(imported, digest)).toBe(signature);
  });

  it('signs digests only and refuses a key that is not PKCS8 Ed25519', async () => {
    const generated = await generateSigningKey();
    expect(() => signHash(generated.privateKey, 'abc')).toThrow(SigningError);
    await expect(importPrivateKey('bm90IGEga2V5')).rejects.toThrow(SigningError);
  });
});

describe('block hash', () => {
  it('matches a vector computed outside this codebase', async () => {
    expect(encodeBlock(header)).toBe(
      `{"block_no":1,"encoding_version":1,"first_ws_seq":1,"last_ws_seq":7,"merkle_root":"${MERKLE_ROOT_7}","prev_block_hash":"${ZERO_HASH}","record":"trails.ledger.block","sealed_at":1767225600000,"workspace_id":"ws_01"}`,
    );
    expect(await computeBlockHash(header)).toBe(
      'f53efb96bccfa4849670e1e83729d60bcc142c4763e3a115f81d44d2833f1c1e',
    );
  });

  it('changes when any header field changes', async () => {
    const original = await computeBlockHash(header);
    const later: BlockHeaderFields = {
      ...header,
      blockNo: 2,
      prevBlockHash: MERKLE_ROOT_7,
      firstWsSeq: 8,
      lastWsSeq: 9,
    };
    const changes: [BlockHeaderFields, Partial<BlockHeaderFields>][] = [
      [header, { workspaceId: 'ws_02' }],
      [header, { firstWsSeq: 2 }],
      [header, { lastWsSeq: 6 }],
      [header, { merkleRoot: flipBit(MERKLE_ROOT_7) }],
      [header, { sealedAt: T0 + 1 }],
      [later, { blockNo: 3 }],
      [later, { prevBlockHash: flipBit(MERKLE_ROOT_7) }],
    ];
    expect(await computeBlockHash(later)).not.toBe(original);
    for (const [base, change] of changes) {
      expect(await computeBlockHash({ ...base, ...change })).not.toBe(await computeBlockHash(base));
    }
  });

  it('refuses a malformed header', () => {
    const invalid: [string, Partial<BlockHeaderFields>][] = [
      ['encodingVersion', { encodingVersion: 2 }],
      ['workspaceId', { workspaceId: '' }],
      ['blockNo', { blockNo: 0 }],
      ['prevBlockHash', { prevBlockHash: 'abc' }],
      ['prevBlockHash', { prevBlockHash: MERKLE_ROOT_7 }],
      ['prevBlockHash', { blockNo: 2 }],
      ['firstWsSeq', { firstWsSeq: 0 }],
      ['lastWsSeq', { firstWsSeq: 8 }],
      ['merkleRoot', { merkleRoot: MERKLE_ROOT_7.toUpperCase() }],
      ['sealedAt', { sealedAt: -1 }],
    ];
    for (const [field, change] of invalid) {
      expect(() => encodeBlock({ ...header, ...change })).toThrow(LedgerBlockError);
      expect(() => encodeBlock({ ...header, ...change })).toThrow(new RegExp(`^${field}:`));
    }
  });
});

describe('sealBlock and verifyBlock', () => {
  async function sealed(): Promise<{ block: SealedBlock; keys: Map<string, TrustedKey> }> {
    const { signer, publicKey } = await newSigner();
    const block = await sealBlock({
      workspaceId: 'ws_01',
      blockNo: 1,
      prevBlockHash: ZERO_HASH,
      firstWsSeq: 1,
      entryHashes: await entryHashes(7),
      sealedAt: T0,
      signer,
    });
    return { block, keys: await trusted([await createRootKeyRecord(publicKey, T0)]) };
  }

  it('seals the entries under their Merkle root and signs the block hash', async () => {
    const { block, keys } = await sealed();
    expect(block.merkleRoot).toBe(MERKLE_ROOT_7);
    expect(block.lastWsSeq).toBe(7);
    expect(block.entryCount).toBe(7);
    expect(block.hash).toBe(await computeBlockHash(header));
    expect(block.signingAlgorithm).toBe('Ed25519');
    expect(await verifyBlock(block, keys)).toBeNull();
  });

  it('seals nothing for an empty period', async () => {
    const { signer } = await newSigner();
    await expect(
      sealBlock({
        workspaceId: 'ws_01',
        blockNo: 1,
        prevBlockHash: ZERO_HASH,
        firstWsSeq: 1,
        entryHashes: [],
        sealedAt: T0,
        signer,
      }),
    ).rejects.toThrow(LedgerBlockError);
  });

  it('rejects a block with any header field altered', async () => {
    const { block, keys } = await sealed();
    const altered: Partial<SealedBlock>[] = [
      { workspaceId: 'ws_02' },
      { firstWsSeq: 2, entryCount: 6 },
      { lastWsSeq: 8, entryCount: 8 },
      { merkleRoot: flipBit(block.merkleRoot) },
      { sealedAt: block.sealedAt + 1 },
      { encodingVersion: 1, blockNo: 2, prevBlockHash: block.merkleRoot },
    ];
    for (const change of altered) {
      expect(await verifyBlock({ ...block, ...change }, keys)).toBe('block_hash_mismatch');
    }
  });

  it('rejects an altered header even when the hash is recomputed to match', async () => {
    const { block, keys } = await sealed();
    const forged = { ...block, merkleRoot: flipBit(block.merkleRoot) };
    forged.hash = await computeBlockHash(forged);
    expect(await verifyBlock(forged, keys)).toBe('signature_invalid');
  });

  it('rejects an altered signature, entry count, algorithm or malformed header', async () => {
    const { block, keys } = await sealed();
    expect(await verifyBlock({ ...block, signature: flipBit(block.signature) }, keys)).toBe(
      'signature_invalid',
    );
    expect(await verifyBlock({ ...block, hash: flipBit(block.hash) }, keys)).toBe(
      'block_hash_mismatch',
    );
    expect(await verifyBlock({ ...block, entryCount: 6 }, keys)).toBe('entry_count_mismatch');
    expect(await verifyBlock({ ...block, signingAlgorithm: 'ECDSA-P256' }, keys)).toBe(
      'unsupported_algorithm',
    );
    expect(await verifyBlock({ ...block, blockNo: 0 }, keys)).toBe('malformed_block');
  });

  it('rejects a block signed by a key outside the chain', async () => {
    const { block } = await sealed();
    const other = await newSigner();
    const otherKeys = await trusted([await createRootKeyRecord(other.publicKey, T0)]);
    expect(await verifyBlock(block, otherKeys)).toBe('unknown_signing_key');
    const resigned = {
      ...block,
      signature: await signHash(other.signer.privateKey, block.hash),
    };
    const { keys } = await sealed();
    expect(await verifyBlock(resigned, keys)).toBe('unknown_signing_key');
  });

  it('links a block to the one before it', async () => {
    const { signer } = await newSigner();
    const first = await sealBlock({
      workspaceId: 'ws_01',
      blockNo: 1,
      prevBlockHash: ZERO_HASH,
      firstWsSeq: 1,
      entryHashes: await entryHashes(3),
      sealedAt: T0,
      signer,
    });
    const second = await sealBlock({
      workspaceId: 'ws_01',
      blockNo: 2,
      prevBlockHash: first.hash,
      firstWsSeq: 4,
      entryHashes: await entryHashes(2),
      sealedAt: T0 + 1000,
      signer,
    });
    expect(linksTo(second, first)).toBe(true);
    expect(linksTo({ ...second, prevBlockHash: flipBit(first.hash) }, first)).toBe(false);
    expect(linksTo({ ...second, firstWsSeq: 5 }, first)).toBe(false);
    expect(linksTo({ ...second, blockNo: 3 }, first)).toBe(false);
    expect(linksTo({ ...second, workspaceId: 'ws_02' }, first)).toBe(false);
    expect(linksTo({ ...second, sealedAt: T0 - 1 }, first)).toBe(false);
    expect(linksTo(first, second)).toBe(false);
  });
});

describe('signing keys and rotation', () => {
  it('derives the key id from the public key', async () => {
    expect(await computeKeyId(RFC8032_KEY_1.publicKey)).toBe(
      'key_21fe31dfa154a261626bf854046fd227',
    );
    await expect(computeKeyId('abc')).rejects.toThrow(TypeError);
  });

  it('hashes a key record to a vector computed outside this codebase', async () => {
    const record = await createRootKeyRecord(RFC8032_KEY_1.publicKey, T0);
    expect(await computeKeyRecordHash(record)).toBe(
      '20d9291eb0fd51681b08ad168c56b5ca750428fc7014220cb40d7f1e4fd196fe',
    );
  });

  async function rotated(): Promise<{
    signers: Signer[];
    records: SigningKeyRecord[];
  }> {
    const first = await newSigner();
    const second = await newSigner();
    const third = await newSigner();
    const root = await createRootKeyRecord(first.publicKey, T0);
    const next = await createRotationRecord({
      previous: first.signer,
      publicKey: second.publicKey,
      validFrom: T0 + 1000,
    });
    const last = await createRotationRecord({
      previous: second.signer,
      publicKey: third.publicKey,
      validFrom: T0 + 2000,
    });
    return { signers: [first.signer, second.signer, third.signer], records: [root, next, last] };
  }

  it('accepts a single root key', async () => {
    const { publicKey } = await newSigner();
    const root = await createRootKeyRecord(publicKey, T0);
    const chain = await verifyKeyChain([root]);
    expect(chain.ok && chain.rootKeyId).toBe(root.keyId);
    expect(chain.ok && chain.keys.get(root.keyId)?.validTo).toBeNull();
  });

  it('follows a rotation chain whatever order the records arrive in', async () => {
    const { records } = await rotated();
    for (const order of [records, [...records].reverse()]) {
      const chain = await verifyKeyChain(order);
      expect(chain.ok).toBe(true);
      if (!chain.ok) continue;
      expect(chain.rootKeyId).toBe((records[0] as SigningKeyRecord).keyId);
      expect([...chain.keys.values()].map((key) => key.validTo)).toEqual([
        T0 + 1000,
        T0 + 2000,
        null,
      ]);
    }
  });

  it('pins the root key when the verifier is given one', async () => {
    const { records } = await rotated();
    const rootId = (records[0] as SigningKeyRecord).keyId;
    expect((await verifyKeyChain(records, { trustedRootKeyId: rootId })).ok).toBe(true);
    expect(await verifyKeyChain(records, { trustedRootKeyId: 'key_other' })).toEqual({
      ok: false,
      reason: 'untrusted_root_key',
      keyId: rootId,
    });
  });

  it('rejects a new key that the previous key did not sign', async () => {
    const { records } = await rotated();
    const [root, next, last] = records as [SigningKeyRecord, SigningKeyRecord, SigningKeyRecord];
    const outsider = await newSigner();
    const forged = await createRotationRecord({
      previous: { keyId: root.keyId, privateKey: outsider.signer.privateKey },
      publicKey: outsider.publicKey,
      validFrom: T0 + 1000,
    });
    expect(await verifyKeyChain([root, forged])).toMatchObject({
      ok: false,
      reason: 'rotation_signature_invalid',
    });
    expect(
      await verifyKeyChain([
        root,
        { ...next, rotationSignature: flipBit(next.rotationSignature as string) },
        last,
      ]),
    ).toMatchObject({ ok: false, reason: 'rotation_signature_invalid', keyId: next.keyId });
    expect(
      await verifyKeyChain([root, { ...next, validFrom: next.validFrom + 1 }, last]),
    ).toMatchObject({ ok: false, reason: 'rotation_signature_invalid' });
  });

  it('rejects a broken, forked or malformed set of keys', async () => {
    const { records, signers } = await rotated();
    const [root, next, last] = records as [SigningKeyRecord, SigningKeyRecord, SigningKeyRecord];
    const other = await newSigner();
    const fork = await createRotationRecord({
      previous: signers[0] as Signer,
      publicKey: other.publicKey,
      validFrom: T0 + 1500,
    });
    const early = await createRotationRecord({
      previous: signers[0] as Signer,
      publicKey: other.publicKey,
      validFrom: T0 - 1,
    });
    const cases: [SigningKeyRecord[], string][] = [
      [[], 'no_keys'],
      [[next, last], 'no_root_key'],
      [[root, last], 'unknown_previous_key'],
      [[root, await createRootKeyRecord(other.publicKey, T0)], 'multiple_root_keys'],
      [[root, root], 'duplicate_key'],
      [[root, next, fork], 'forked_rotation'],
      [[root, early], 'rotation_goes_backwards'],
      [[{ ...root, keyId: 'key_wrong' }], 'key_id_mismatch'],
      [[{ ...root, algorithm: 'ECDSA-P256' }], 'unsupported_algorithm'],
      [[{ ...root, publicKey: 'abc' }], 'malformed_key'],
      [[{ ...root, rotationSignature: 'aa' }], 'malformed_key'],
      [[root, { ...next, rotationSignature: null }], 'malformed_key'],
    ];
    for (const [set, reason] of cases) {
      expect(await verifyKeyChain(set)).toMatchObject({ ok: false, reason });
    }
  });

  it('accepts a block only from the key that was current when it was sealed', async () => {
    const { records, signers } = await rotated();
    const keys = await trusted(records);
    const [first, second] = signers as [Signer, Signer, Signer];
    const seal = (signer: Signer, sealedAt: number) =>
      entryHashes(2).then((hashes) =>
        sealBlock({
          workspaceId: 'ws_01',
          blockNo: 1,
          prevBlockHash: ZERO_HASH,
          firstWsSeq: 1,
          entryHashes: hashes,
          sealedAt,
          signer,
        }),
      );
    expect(await verifyBlock(await seal(first, T0 + 500), keys)).toBeNull();
    expect(await verifyBlock(await seal(second, T0 + 1000), keys)).toBeNull();
    expect(await verifyBlock(await seal(first, T0 + 1000), keys)).toBe(
      'signing_key_not_valid_at_seal',
    );
    expect(await verifyBlock(await seal(second, T0 + 999), keys)).toBe(
      'signing_key_not_valid_at_seal',
    );
    expect(await verifyBlock(await seal(first, T0 - 1), keys)).toBe(
      'signing_key_not_valid_at_seal',
    );
    const firstKey = keys.get(first.keyId) as TrustedKey;
    expect(keyValidAt(firstKey, T0)).toBe(true);
    expect(keyValidAt(firstKey, T0 + 1000)).toBe(false);
  });
});
