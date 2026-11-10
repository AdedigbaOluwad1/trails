import { bytesToHex, concatBytes, hexToBytes } from './bytes';
import { isSha256Hex, sha256Bytes } from './canonical';

const LEAF_PREFIX = new Uint8Array([0x00]);
const NODE_PREFIX = new Uint8Array([0x01]);

export type SiblingPosition = 'left' | 'right';

export interface InclusionStep {
  hash: string;
  position: SiblingPosition;
}

export interface InclusionClaim {
  entryHash: string;
  leafIndex: number;
  leafCount: number;
  siblings: readonly InclusionStep[];
  root: string;
}

export class MerkleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MerkleError';
  }
}

function requireHash(value: unknown): asserts value is string {
  if (!isSha256Hex(value)) throw new MerkleError('Expected a SHA-256 hex digest.');
}

export async function leafHash(entryHash: string): Promise<string> {
  requireHash(entryHash);
  return bytesToHex(await sha256Bytes(concatBytes(LEAF_PREFIX, hexToBytes(entryHash))));
}

export async function nodeHash(left: string, right: string): Promise<string> {
  requireHash(left);
  requireHash(right);
  return bytesToHex(
    await sha256Bytes(concatBytes(NODE_PREFIX, hexToBytes(left), hexToBytes(right))),
  );
}

async function nextLevel(level: readonly string[]): Promise<string[]> {
  const next: string[] = [];
  for (let index = 0; index < level.length; index += 2) {
    const left = level[index] as string;
    const right = level[index + 1];
    next.push(right === undefined ? left : await nodeHash(left, right));
  }
  return next;
}

async function buildLevels(entryHashes: readonly string[]): Promise<string[][]> {
  if (entryHashes.length === 0) throw new MerkleError('A tree needs at least one entry.');
  const levels: string[][] = [await Promise.all(entryHashes.map(leafHash))];
  while ((levels[levels.length - 1] as string[]).length > 1) {
    levels.push(await nextLevel(levels[levels.length - 1] as string[]));
  }
  return levels;
}

export async function merkleRoot(entryHashes: readonly string[]): Promise<string> {
  const levels = await buildLevels(entryHashes);
  return (levels[levels.length - 1] as string[])[0] as string;
}

export function siblingPositions(leafIndex: number, leafCount: number): SiblingPosition[] {
  if (!Number.isSafeInteger(leafCount) || leafCount < 1) {
    throw new MerkleError('The leaf count must be a positive integer.');
  }
  if (!Number.isSafeInteger(leafIndex) || leafIndex < 0 || leafIndex >= leafCount) {
    throw new MerkleError('The leaf index is outside the tree.');
  }
  const positions: SiblingPosition[] = [];
  let index = leafIndex;
  let width = leafCount;
  while (width > 1) {
    if (index % 2 === 1) positions.push('left');
    else if (index + 1 < width) positions.push('right');
    index = Math.floor(index / 2);
    width = Math.ceil(width / 2);
  }
  return positions;
}

export async function inclusionProof(
  entryHashes: readonly string[],
  leafIndex: number,
): Promise<InclusionStep[]> {
  const levels = await buildLevels(entryHashes);
  siblingPositions(leafIndex, entryHashes.length);
  const steps: InclusionStep[] = [];
  let index = leafIndex;
  for (const level of levels.slice(0, -1)) {
    const sibling = index % 2 === 1 ? level[index - 1] : level[index + 1];
    if (sibling !== undefined) {
      steps.push({ hash: sibling, position: index % 2 === 1 ? 'left' : 'right' });
    }
    index = Math.floor(index / 2);
  }
  return steps;
}

export async function verifyInclusion(claim: InclusionClaim): Promise<boolean> {
  if (!isSha256Hex(claim.entryHash) || !isSha256Hex(claim.root)) return false;
  let expected: SiblingPosition[];
  try {
    expected = siblingPositions(claim.leafIndex, claim.leafCount);
  } catch {
    return false;
  }
  if (expected.length !== claim.siblings.length) return false;
  let current = await leafHash(claim.entryHash);
  for (const [index, step] of claim.siblings.entries()) {
    if (!isSha256Hex(step.hash) || step.position !== expected[index]) return false;
    current =
      step.position === 'left'
        ? await nodeHash(step.hash, current)
        : await nodeHash(current, step.hash);
  }
  return current === claim.root;
}
