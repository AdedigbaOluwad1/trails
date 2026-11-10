import { describe, expect, it } from 'vitest';
import { sha256Hex } from './canonical';
import {
  MerkleError,
  inclusionProof,
  leafHash,
  merkleRoot,
  nodeHash,
  siblingPositions,
  verifyInclusion,
} from './merkle';

const ROOTS: Record<number, string> = {
  1: '33186f3bfa6b0fd360526e6ea4fa5fe220f19e2aacf0724c5d96544e5cf79783',
  2: 'fc8467efcbd3b777761e745762ced1458454b2c06a00f7d4467ed7527d62021f',
  3: '7bdaffb967b1cfcd9e66358ac867c44aa2868bbbda12b7ca9f4d3460b12335fd',
  4: 'a7cd7789da6579a14b261fabd40ef1a06c4cc7c0e32c4911d9a474ea35699b3d',
  5: 'f971e42faca9f4d7d545b5498769bf3380d70534518151134cd36cc29d74ca2e',
  6: '0b6a3f621ce869c2c2e6cf6a1e868157593c067722d5c04cc5b2bb7a81f27f31',
  7: '74cc9f1255af84a096a55c400ea41321d1a354aab38ec0690045b79c6be6b458',
};

async function entries(count: number): Promise<string[]> {
  return Promise.all(Array.from({ length: count }, (_, index) => sha256Hex(`entry-${index + 1}`)));
}

function flipBit(hash: string): string {
  const last = (Number.parseInt(hash.charAt(63), 16) ^ 1).toString(16);
  return `${hash.slice(0, 63)}${last}`;
}

describe('merkleRoot', () => {
  it.each([1, 2, 3, 4, 5, 6, 7])(
    'matches the vector for %i leaves, computed outside this codebase',
    async (count) => {
      expect(await merkleRoot(await entries(count))).toBe(ROOTS[count]);
    },
  );

  it('hashes a single leaf with the leaf prefix, so the root is not the entry hash', async () => {
    const [only] = await entries(1);
    expect(await merkleRoot([only as string])).toBe(await leafHash(only as string));
    expect(await merkleRoot([only as string])).not.toBe(only);
  });

  it('separates leaves from nodes', async () => {
    const [a, b] = (await entries(2)) as [string, string];
    const root = await merkleRoot([a, b]);
    expect(root).toBe(await nodeHash(await leafHash(a), await leafHash(b)));
    expect(await merkleRoot([root])).not.toBe(root);
    expect(await leafHash(a)).not.toBe(await nodeHash(a, a));
  });

  it('does not treat a repeated last leaf as the same tree', async () => {
    const three = await entries(3);
    expect(await merkleRoot([...three, three[2] as string])).not.toBe(await merkleRoot(three));
  });

  it('depends on leaf order', async () => {
    const [a, b, c] = (await entries(3)) as [string, string, string];
    expect(await merkleRoot([b, a, c])).not.toBe(await merkleRoot([a, b, c]));
  });

  it('refuses an empty tree and malformed hashes', async () => {
    await expect(merkleRoot([])).rejects.toThrow(MerkleError);
    await expect(merkleRoot(['abc'])).rejects.toThrow(MerkleError);
  });
});

describe('inclusion proofs', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 16, 17, 33])(
    'proves every leaf of a tree with %i leaves',
    async (count) => {
      const hashes = await entries(count);
      const root = await merkleRoot(hashes);
      for (const [leafIndex, entryHash] of hashes.entries()) {
        const siblings = await inclusionProof(hashes, leafIndex);
        expect(siblings.map((step) => step.position)).toEqual(siblingPositions(leafIndex, count));
        expect(
          await verifyInclusion({ entryHash, leafIndex, leafCount: count, siblings, root }),
        ).toBe(true);
      }
    },
  );

  it('needs no siblings for a single leaf', async () => {
    const hashes = await entries(1);
    expect(await inclusionProof(hashes, 0)).toEqual([]);
    expect(
      await verifyInclusion({
        entryHash: hashes[0] as string,
        leafIndex: 0,
        leafCount: 1,
        siblings: [],
        root: ROOTS[1] as string,
      }),
    ).toBe(true);
  });

  it('skips the level where an unpaired node is carried up', async () => {
    const hashes = await entries(5);
    expect(await inclusionProof(hashes, 4)).toHaveLength(1);
    expect(siblingPositions(4, 5)).toEqual(['left']);
    expect(siblingPositions(0, 5)).toEqual(['right', 'right', 'right']);
  });

  it('fails for a tampered leaf', async () => {
    const hashes = await entries(7);
    const root = await merkleRoot(hashes);
    for (const [leafIndex, entryHash] of hashes.entries()) {
      const siblings = await inclusionProof(hashes, leafIndex);
      expect(
        await verifyInclusion({
          entryHash: flipBit(entryHash),
          leafIndex,
          leafCount: 7,
          siblings,
          root,
        }),
      ).toBe(false);
    }
  });

  it('fails for a tampered sibling at any level', async () => {
    const hashes = await entries(7);
    const root = await merkleRoot(hashes);
    for (const [leafIndex, entryHash] of hashes.entries()) {
      const siblings = await inclusionProof(hashes, leafIndex);
      for (const tampered of siblings.keys()) {
        const changed = siblings.map((step, index) =>
          index === tampered ? { ...step, hash: flipBit(step.hash) } : step,
        );
        expect(
          await verifyInclusion({ entryHash, leafIndex, leafCount: 7, siblings: changed, root }),
        ).toBe(false);
      }
    }
  });

  it('fails when a sibling is put on the other side', async () => {
    const hashes = await entries(4);
    const root = await merkleRoot(hashes);
    const siblings = await inclusionProof(hashes, 1);
    const swapped = siblings.map((step, index) =>
      index === 0 ? { ...step, position: 'right' as const } : step,
    );
    expect(
      await verifyInclusion({
        entryHash: hashes[1] as string,
        leafIndex: 1,
        leafCount: 4,
        siblings: swapped,
        root,
      }),
    ).toBe(false);
  });

  it('fails when the proof is used for another position, count or root', async () => {
    const hashes = await entries(6);
    const root = await merkleRoot(hashes);
    const siblings = await inclusionProof(hashes, 2);
    const claim = { entryHash: hashes[2] as string, leafIndex: 2, leafCount: 6, siblings, root };
    expect(await verifyInclusion(claim)).toBe(true);
    expect(await verifyInclusion({ ...claim, leafIndex: 3 })).toBe(false);
    expect(await verifyInclusion({ ...claim, leafIndex: 6 })).toBe(false);
    expect(await verifyInclusion({ ...claim, leafIndex: -1 })).toBe(false);
    expect(await verifyInclusion({ ...claim, leafCount: 3 })).toBe(false);
    expect(await verifyInclusion({ ...claim, leafCount: 0 })).toBe(false);
    expect(await verifyInclusion({ ...claim, root: flipBit(root) })).toBe(false);
    expect(await verifyInclusion({ ...claim, siblings: siblings.slice(1) })).toBe(false);
    expect(
      await verifyInclusion({
        ...claim,
        siblings: [...siblings, siblings[0] as (typeof siblings)[0]],
      }),
    ).toBe(false);
  });

  it('fails for an entry from another tree', async () => {
    const hashes = await entries(4);
    const root = await merkleRoot(hashes);
    const siblings = await inclusionProof(hashes, 0);
    expect(
      await verifyInclusion({
        entryHash: await sha256Hex('entry-from-another-case'),
        leafIndex: 0,
        leafCount: 4,
        siblings,
        root,
      }),
    ).toBe(false);
  });

  it('does not accept an inner node as a leaf', async () => {
    const hashes = await entries(4);
    const root = await merkleRoot(hashes);
    const inner = await nodeHash(
      await leafHash(hashes[0] as string),
      await leafHash(hashes[1] as string),
    );
    const upper = (await inclusionProof(hashes, 0)).slice(1);
    expect(
      await verifyInclusion({
        entryHash: inner,
        leafIndex: 0,
        leafCount: 2,
        siblings: upper,
        root,
      }),
    ).toBe(false);
  });

  it('refuses to build a proof outside the tree', async () => {
    const hashes = await entries(3);
    await expect(inclusionProof(hashes, 3)).rejects.toThrow(MerkleError);
    await expect(inclusionProof([], 0)).rejects.toThrow(MerkleError);
  });
});
