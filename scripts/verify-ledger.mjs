#!/usr/bin/env node
import { webcrypto as crypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { TextEncoder } from 'node:util';

const SUPPORTED_BUNDLE_VERSIONS = [1];
const SUPPORTED_ENCODING_VERSIONS = [1];
const SIGNING_ALGORITHM = 'Ed25519';
const ZERO_HASH = '0'.repeat(64);
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const SIGNATURE_PATTERN = /^[0-9a-f]{128}$/;
const KEY_ID_HEX_CHARS = 32;

const USAGE = `Usage: node verify-ledger.mjs <bundle.json> [options]

Checks a trails proof bundle without contacting any service.

Options:
  --root-key <key_id>   Fail unless the first signing key in the bundle has this id.
  --anchors <file>      JSON array of { "block_no": number, "hash": string } heads you
                        received yourself, for example from the ledger.sealed webhook.
  --json                Print the result as JSON.
  --help                Show this text.

Exit code 0 means every check passed, 1 means a check failed, 2 means the
command or a file could not be read.`;

const encoder = new TextEncoder();

function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const parts = [];
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new TypeError(`Unsupported value of type ${typeof value}`);
}

function toHex(bytes) {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function sha256Hex(text) {
  return toHex(await sha256(encoder.encode(text)));
}

function isHash(value) {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

function isCount(value, minimum) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function isText(value) {
  return typeof value === 'string' && value.length > 0;
}

function isTextOrNull(value) {
  return value === null || isText(value);
}

function entryShapeError(entry) {
  if (entry === null || typeof entry !== 'object') return 'entry is not an object';
  if (!SUPPORTED_ENCODING_VERSIONS.includes(entry.encoding_version)) {
    return 'unsupported encoding_version';
  }
  if (!isText(entry.workspace_id)) return 'workspace_id is missing';
  if (!isText(entry.kind)) return 'kind is missing';
  if (!isCount(entry.ws_seq, 1)) return 'ws_seq is not a positive integer';
  if (!isCount(entry.seq, 1)) return 'seq is not a positive integer';
  if (!isCount(entry.created_at, 0)) return 'created_at is not epoch milliseconds';
  for (const field of ['case_id', 'investigation_id', 'tool', 'tool_version_id']) {
    if (!isTextOrNull(entry[field])) return `${field} is malformed`;
  }
  for (const field of [
    'input_hash',
    'output_hash',
    'payload_hash',
    'prev_hash',
    'ws_prev_hash',
    'hash',
  ]) {
    if (!isHash(entry[field])) return `${field} is not a SHA-256 hex digest`;
  }
  return null;
}

function entryHash(entry) {
  return sha256Hex(
    canonicalJson({
      record: 'trails.ledger.entry',
      encoding_version: entry.encoding_version,
      workspace_id: entry.workspace_id,
      case_id: entry.case_id,
      investigation_id: entry.investigation_id,
      seq: entry.seq,
      ws_seq: entry.ws_seq,
      created_at: entry.created_at,
      kind: entry.kind,
      tool: entry.tool,
      tool_version_id: entry.tool_version_id,
      input_hash: entry.input_hash,
      output_hash: entry.output_hash,
      payload_hash: entry.payload_hash,
      prev_hash: entry.prev_hash,
      ws_prev_hash: entry.ws_prev_hash,
    }),
  );
}

function blockShapeError(block) {
  if (block === null || typeof block !== 'object') return 'block is not an object';
  if (!SUPPORTED_ENCODING_VERSIONS.includes(block.encoding_version)) {
    return 'unsupported encoding_version';
  }
  if (!isText(block.id)) return 'id is missing';
  if (!isText(block.workspace_id)) return 'workspace_id is missing';
  if (!isCount(block.block_no, 1)) return 'block_no is not a positive integer';
  if (!isCount(block.first_ws_seq, 1)) return 'first_ws_seq is not a positive integer';
  if (!isCount(block.last_ws_seq, block.first_ws_seq)) return 'last_ws_seq is before first_ws_seq';
  if (!isCount(block.sealed_at, 0)) return 'sealed_at is not epoch milliseconds';
  for (const field of ['prev_block_hash', 'merkle_root', 'hash']) {
    if (!isHash(block[field])) return `${field} is not a SHA-256 hex digest`;
  }
  if ((block.block_no === 1) !== (block.prev_block_hash === ZERO_HASH)) {
    return 'prev_block_hash is the zero hash for the first block only';
  }
  return null;
}

function blockHash(block) {
  return sha256Hex(
    canonicalJson({
      record: 'trails.ledger.block',
      encoding_version: block.encoding_version,
      workspace_id: block.workspace_id,
      block_no: block.block_no,
      prev_block_hash: block.prev_block_hash,
      first_ws_seq: block.first_ws_seq,
      last_ws_seq: block.last_ws_seq,
      merkle_root: block.merkle_root,
      sealed_at: block.sealed_at,
    }),
  );
}

function keyRecordHash(key) {
  return sha256Hex(
    canonicalJson({
      record: 'trails.ledger.signing_key',
      encoding_version: key.encoding_version,
      key_id: key.key_id,
      algorithm: key.algorithm,
      public_key: key.public_key,
      valid_from: key.valid_from,
      previous_key_id: key.previous_key_id,
    }),
  );
}

async function keyIdOf(publicKey) {
  return `key_${toHex(await sha256(fromHex(publicKey))).slice(0, KEY_ID_HEX_CHARS)}`;
}

async function signatureValid(publicKey, hash, signature) {
  if (!isHash(publicKey) || !isHash(hash)) return false;
  if (typeof signature !== 'string' || !SIGNATURE_PATTERN.test(signature)) return false;
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      fromHex(publicKey),
      { name: SIGNING_ALGORITHM },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify(
      { name: SIGNING_ALGORITHM },
      key,
      fromHex(signature),
      fromHex(hash),
    );
  } catch {
    return false;
  }
}

async function leafHash(hash) {
  return toHex(await sha256(concat(new Uint8Array([0]), fromHex(hash))));
}

async function nodeHash(left, right) {
  return toHex(await sha256(concat(new Uint8Array([1]), fromHex(left), fromHex(right))));
}

function siblingPositions(leafIndex, leafCount) {
  const positions = [];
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

async function inclusionValid(hash, leafIndex, leafCount, siblings, root) {
  if (!Array.isArray(siblings)) return false;
  const expected = siblingPositions(leafIndex, leafCount);
  if (expected.length !== siblings.length) return false;
  let current = await leafHash(hash);
  for (const [index, step] of siblings.entries()) {
    if (step === null || typeof step !== 'object') return false;
    if (!isHash(step.hash) || step.position !== expected[index]) return false;
    current =
      step.position === 'left'
        ? await nodeHash(step.hash, current)
        : await nodeHash(current, step.hash);
  }
  return current === root;
}

function broken(reason, detail, at = {}) {
  return {
    reason,
    detail,
    ws_seq: at.ws_seq ?? null,
    seq: at.seq ?? null,
    entry_id: at.entry_id ?? null,
    block_no: at.block_no ?? null,
    key_id: at.key_id ?? null,
  };
}

function atEntry(entry) {
  return {
    ws_seq: isCount(entry?.ws_seq, 1) ? entry.ws_seq : null,
    seq: isCount(entry?.seq, 1) ? entry.seq : null,
    entry_id: isText(entry?.id) ? entry.id : null,
  };
}

async function checkKeys(bundle, options) {
  const records = bundle.keys;
  if (records.length === 0) {
    return bundle.blocks.length === 0
      ? { keys: new Map(), rootKeyId: null }
      : { failure: broken('key_chain_invalid', 'The bundle has sealed blocks but no keys.') };
  }
  const byId = new Map();
  for (const key of records) {
    const at = { key_id: isText(key?.key_id) ? key.key_id : null };
    if (key === null || typeof key !== 'object' || !isText(key.key_id)) {
      return { failure: broken('key_chain_invalid', 'A key record is malformed.', at) };
    }
    if (!isHash(key.public_key) || !isCount(key.valid_from, 0)) {
      return { failure: broken('key_chain_invalid', 'A key record is malformed.', at) };
    }
    if (!SUPPORTED_ENCODING_VERSIONS.includes(key.encoding_version)) {
      return { failure: broken('key_chain_invalid', 'Unsupported key encoding version.', at) };
    }
    if (key.algorithm !== SIGNING_ALGORITHM) {
      return {
        failure: broken('key_chain_invalid', `Unsupported algorithm ${key.algorithm}.`, at),
      };
    }
    if (key.key_id !== (await keyIdOf(key.public_key))) {
      return { failure: broken('key_chain_invalid', 'The key id does not match the key.', at) };
    }
    if (byId.has(key.key_id)) {
      return { failure: broken('key_chain_invalid', 'A key appears twice.', at) };
    }
    byId.set(key.key_id, key);
  }
  const roots = records.filter(
    (key) => key.previous_key_id === null || key.previous_key_id === undefined,
  );
  if (roots.length !== 1) {
    return {
      failure: broken('key_chain_invalid', `Expected one first key and found ${roots.length}.`),
    };
  }
  const root = roots[0];
  if (options.rootKey && options.rootKey !== root.key_id) {
    return {
      failure: broken(
        'key_chain_invalid',
        `The first key is ${root.key_id}, not the expected ${options.rootKey}.`,
        { key_id: root.key_id },
      ),
    };
  }
  const successor = new Map();
  for (const key of records) {
    if (key === root) continue;
    if (!byId.has(key.previous_key_id)) {
      return {
        failure: broken(
          'key_chain_invalid',
          'A key names a previous key that is not in the bundle.',
          {
            key_id: key.key_id,
          },
        ),
      };
    }
    if (successor.has(key.previous_key_id)) {
      return {
        failure: broken('key_chain_invalid', 'Two keys claim to replace the same key.', {
          key_id: key.key_id,
        }),
      };
    }
    successor.set(key.previous_key_id, key);
  }
  const keys = new Map();
  let current = root;
  for (;;) {
    const next = successor.get(current.key_id);
    keys.set(current.key_id, { ...current, valid_to: next ? next.valid_from : null });
    if (!next) break;
    if (next.valid_from < current.valid_from) {
      return {
        failure: broken('key_chain_invalid', 'A key rotation goes backwards in time.', {
          key_id: next.key_id,
        }),
      };
    }
    const signed = await signatureValid(
      current.public_key,
      await keyRecordHash(next),
      next.rotation_signature,
    );
    if (!signed) {
      return {
        failure: broken('key_chain_invalid', 'A key was not signed by the key before it.', {
          key_id: next.key_id,
        }),
      };
    }
    current = next;
  }
  if (keys.size !== records.length) {
    return { failure: broken('key_chain_invalid', 'A key is not connected to the first key.') };
  }
  return { keys, rootKeyId: root.key_id };
}

async function checkEntries(bundle) {
  const entries = [...bundle.entries].sort((a, b) => (a?.seq ?? 0) - (b?.seq ?? 0));
  let previous = null;
  for (const [index, entry] of entries.entries()) {
    const shape = entryShapeError(entry);
    if (shape) return broken('bundle_malformed', `Entry ${index + 1}: ${shape}.`, atEntry(entry));
    const at = atEntry(entry);
    if (entry.workspace_id !== bundle.workspace_id || entry.case_id !== bundle.case_id) {
      return broken(
        'foreign_entry',
        `The entry belongs to ${entry.workspace_id} / ${entry.case_id}, not to this case.`,
        at,
      );
    }
    if ((await entryHash(entry)) !== entry.hash) {
      return broken('entry_hash_mismatch', 'The stored hash does not match the entry.', at);
    }
    const expectedSeq = index + 1;
    if (entry.seq < expectedSeq) {
      return broken('case_chain_broken', `Sequence number ${entry.seq} appears twice.`, at);
    }
    if (entry.seq > expectedSeq) {
      return broken('missing_entry', `Entry ${expectedSeq} of the case is missing.`, {
        ...at,
        seq: expectedSeq,
        ws_seq: null,
        entry_id: null,
      });
    }
    if (entry.prev_hash !== (previous ? previous.hash : ZERO_HASH)) {
      return broken(
        'case_chain_broken',
        'prev_hash does not match the entry before it in the case.',
        at,
      );
    }
    if (previous && entry.created_at < previous.created_at) {
      return broken('timestamp_backwards', 'The entry is dated before the one before it.', at);
    }
    if (previous && entry.ws_seq <= previous.ws_seq) {
      return broken(
        'workspace_chain_broken',
        'The workspace sequence does not increase along the case.',
        at,
      );
    }
    if (previous && entry.ws_seq === previous.ws_seq + 1 && entry.ws_prev_hash !== previous.hash) {
      return broken(
        'workspace_chain_broken',
        'ws_prev_hash does not match the entry before it in the workspace.',
        at,
      );
    }
    if (entry.ws_seq === 1 && entry.ws_prev_hash !== ZERO_HASH) {
      return broken('workspace_chain_broken', 'The first workspace entry has a predecessor.', at);
    }
    previous = entry;
  }
  return null;
}

async function checkBlocks(bundle, keys) {
  const blocks = [...bundle.blocks].sort((a, b) => (a?.block_no ?? 0) - (b?.block_no ?? 0));
  let previous = null;
  for (const block of blocks) {
    const at = { block_no: isCount(block?.block_no, 1) ? block.block_no : null };
    const shape = blockShapeError(block);
    if (shape) return broken('bundle_malformed', `Block: ${shape}.`, at);
    if (block.workspace_id !== bundle.workspace_id) {
      return broken('foreign_entry', 'The block belongs to another workspace.', at);
    }
    if (block.entry_count !== block.last_ws_seq - block.first_ws_seq + 1) {
      return broken('block_hash_mismatch', 'entry_count does not match the entry range.', at);
    }
    if ((await blockHash(block)) !== block.hash) {
      return broken('block_hash_mismatch', 'The stored hash does not match the block header.', at);
    }
    const key = keys.get(block.signing_key_id);
    if (block.signing_algorithm !== SIGNING_ALGORITHM || !key) {
      return broken('signature_invalid', 'The block names a signing key that is not trusted.', {
        ...at,
        key_id: isText(block.signing_key_id) ? block.signing_key_id : null,
      });
    }
    const current =
      block.sealed_at >= key.valid_from &&
      (key.valid_to === null || block.sealed_at < key.valid_to);
    if (!current) {
      return broken(
        'signature_invalid',
        'The signing key was not current when the block was sealed.',
        {
          ...at,
          key_id: key.key_id,
        },
      );
    }
    if (!(await signatureValid(key.public_key, block.hash, block.signature))) {
      return broken('signature_invalid', 'The block signature does not verify.', {
        ...at,
        key_id: key.key_id,
      });
    }
    if (previous) {
      if (block.block_no === previous.block_no) {
        return broken('block_link_broken', 'A block number appears twice.', at);
      }
      const adjacent = block.block_no === previous.block_no + 1;
      if (adjacent && block.prev_block_hash !== previous.hash) {
        return broken(
          'block_link_broken',
          'prev_block_hash does not match the block before it.',
          at,
        );
      }
      if (adjacent && block.first_ws_seq !== previous.last_ws_seq + 1) {
        return broken(
          'block_link_broken',
          'The entry range does not follow the block before it.',
          at,
        );
      }
      if (block.first_ws_seq <= previous.last_ws_seq || block.sealed_at < previous.sealed_at) {
        return broken(
          'block_link_broken',
          'The block overlaps or predates the block before it.',
          at,
        );
      }
    }
    previous = block;
  }
  return null;
}

async function checkProofs(bundle) {
  const entriesBySeq = new Map(bundle.entries.map((entry) => [entry.ws_seq, entry]));
  const blocksById = new Map(bundle.blocks.map((block) => [block.id, block]));
  const proven = new Set();
  const usedBlocks = new Set();
  for (const proof of bundle.proofs) {
    if (proof === null || typeof proof !== 'object' || !isCount(proof.ws_seq, 1)) {
      return { failure: broken('bundle_malformed', 'A proof is malformed.') };
    }
    const entry = entriesBySeq.get(proof.ws_seq);
    if (!entry) {
      return {
        failure: broken('missing_entry', 'A proof refers to an entry that is not in the bundle.', {
          ws_seq: proof.ws_seq,
        }),
      };
    }
    const at = atEntry(entry);
    if (proven.has(proof.ws_seq)) {
      return { failure: broken('bundle_malformed', 'An entry has two proofs.', at) };
    }
    const block = blocksById.get(proof.block_id);
    if (!block) {
      return {
        failure: broken(
          'merkle_root_mismatch',
          'The proof names a block that is not in the bundle.',
          at,
        ),
      };
    }
    const inRange = entry.ws_seq >= block.first_ws_seq && entry.ws_seq <= block.last_ws_seq;
    if (!inRange || proof.leaf_index !== entry.ws_seq - block.first_ws_seq) {
      return {
        failure: broken('merkle_root_mismatch', 'The proof places the entry outside its block.', {
          ...at,
          block_no: block.block_no,
        }),
      };
    }
    const included = await inclusionValid(
      entry.hash,
      proof.leaf_index,
      block.entry_count,
      proof.siblings,
      block.merkle_root,
    );
    if (!included) {
      return {
        failure: broken(
          'merkle_root_mismatch',
          'The entry is not under the Merkle root of its block.',
          {
            ...at,
            block_no: block.block_no,
          },
        ),
      };
    }
    proven.add(proof.ws_seq);
    usedBlocks.add(block.id);
  }
  const lastSealed = bundle.blocks.reduce((last, block) => Math.max(last, block.last_ws_seq), 0);
  const unsealed = bundle.entries.filter((entry) => !proven.has(entry.ws_seq));
  for (const entry of unsealed) {
    if (entry.ws_seq <= lastSealed) {
      return {
        failure: broken('missing_proof', 'A sealed entry has no inclusion proof.', atEntry(entry)),
      };
    }
  }
  if (unsealed.length !== bundle.unsealed_entries) {
    return {
      failure: broken(
        'bundle_malformed',
        `The bundle says ${bundle.unsealed_entries} entries are unsealed and ${unsealed.length} are.`,
      ),
    };
  }
  for (const block of bundle.blocks) {
    if (!usedBlocks.has(block.id)) {
      return {
        failure: broken('bundle_malformed', 'A block holds no entry of this case.', {
          block_no: block.block_no,
        }),
      };
    }
  }
  return { sealed: proven.size, unsealed: unsealed.length };
}

function checkAnchors(bundle, external) {
  const blocksById = new Map(bundle.blocks.map((block) => [block.id, block]));
  const blocksByNo = new Map(bundle.blocks.map((block) => [block.block_no, block]));
  let checked = 0;
  for (const anchor of bundle.anchors) {
    const block = blocksById.get(anchor?.block_id);
    if (!block) return { failure: broken('bundle_malformed', 'An anchor names an unknown block.') };
    if (anchor.head_hash !== block.hash) {
      return {
        failure: broken('anchor_mismatch', 'A recorded anchor does not match its block.', {
          block_no: block.block_no,
        }),
      };
    }
    checked += 1;
  }
  let externalChecked = 0;
  let externalSkipped = 0;
  for (const head of external) {
    const block = blocksByNo.get(head.block_no);
    if (!block) {
      externalSkipped += 1;
      continue;
    }
    if (head.hash !== block.hash) {
      return {
        failure: broken(
          'anchor_mismatch',
          'The block does not match the head you received when it was sealed.',
          { block_no: block.block_no },
        ),
      };
    }
    externalChecked += 1;
  }
  return { checked, externalChecked, externalSkipped };
}

function bundleShapeError(bundle) {
  if (bundle === null || typeof bundle !== 'object' || Array.isArray(bundle)) {
    return 'The bundle is not a JSON object.';
  }
  if (!SUPPORTED_BUNDLE_VERSIONS.includes(bundle.version)) {
    return `Unsupported bundle version ${String(bundle.version)}.`;
  }
  if (!isText(bundle.workspace_id) || !isText(bundle.case_id)) {
    return 'workspace_id or case_id is missing.';
  }
  for (const field of ['entries', 'proofs', 'blocks', 'anchors', 'keys']) {
    if (!Array.isArray(bundle[field])) return `${field} is not a list.`;
  }
  if (!isCount(bundle.unsealed_entries, 0)) return 'unsealed_entries is not a count.';
  return null;
}

export async function verifyBundle(bundle, options = {}) {
  const summary = {
    ok: false,
    workspace_id: bundle?.workspace_id ?? null,
    case_id: bundle?.case_id ?? null,
    entries_checked: 0,
    sealed_entries: 0,
    unsealed_entries: 0,
    blocks_checked: 0,
    anchors_checked: 0,
    external_anchors_checked: 0,
    external_anchors_not_in_bundle: 0,
    root_key_id: null,
    first_break: null,
  };
  const stop = (failure) => ({ ...summary, first_break: failure });

  const shape = bundleShapeError(bundle);
  if (shape) return stop(broken('bundle_malformed', shape));

  const keyCheck = await checkKeys(bundle, options);
  if (keyCheck.failure) return stop(keyCheck.failure);
  summary.root_key_id = keyCheck.rootKeyId;

  const entryFailure = await checkEntries(bundle);
  if (entryFailure) return stop(entryFailure);
  summary.entries_checked = bundle.entries.length;

  const blockFailure = await checkBlocks(bundle, keyCheck.keys);
  if (blockFailure) return stop(blockFailure);
  summary.blocks_checked = bundle.blocks.length;

  const proofCheck = await checkProofs(bundle);
  if (proofCheck.failure) return stop(proofCheck.failure);
  summary.sealed_entries = proofCheck.sealed;
  summary.unsealed_entries = proofCheck.unsealed;

  const anchorCheck = checkAnchors(bundle, options.anchors ?? []);
  if (anchorCheck.failure) return stop(anchorCheck.failure);
  summary.anchors_checked = anchorCheck.checked;
  summary.external_anchors_checked = anchorCheck.externalChecked;
  summary.external_anchors_not_in_bundle = anchorCheck.externalSkipped;

  return { ...summary, ok: true };
}

function describe(result) {
  const lines = [`Case ${result.case_id ?? '?'} in workspace ${result.workspace_id ?? '?'}`];
  if (result.ok) {
    lines.push('VERIFIED');
    lines.push(`  entries checked: ${result.entries_checked}`);
    lines.push(`  sealed in a signed block: ${result.sealed_entries}`);
    lines.push(`  not yet sealed: ${result.unsealed_entries}`);
    lines.push(`  blocks checked: ${result.blocks_checked}`);
    lines.push(`  anchors in the bundle checked: ${result.anchors_checked}`);
    lines.push(`  your own anchors checked: ${result.external_anchors_checked}`);
    if (result.external_anchors_not_in_bundle > 0) {
      lines.push(`  your own anchors for other blocks: ${result.external_anchors_not_in_bundle}`);
    }
    if (result.root_key_id) {
      lines.push(`  first signing key: ${result.root_key_id}`);
      lines.push('  Compare this key id with the one published for the workspace.');
    }
    if (result.unsealed_entries > 0) {
      lines.push('  Entries that are not yet sealed are linked by hash but carry no signature.');
    }
    return lines.join('\n');
  }
  const failure = result.first_break;
  lines.push('FAILED');
  lines.push(`  reason: ${failure.reason}`);
  lines.push(`  detail: ${failure.detail}`);
  if (failure.seq !== null) lines.push(`  case entry: ${failure.seq}`);
  if (failure.ws_seq !== null) lines.push(`  workspace entry: ${failure.ws_seq}`);
  if (failure.entry_id !== null) lines.push(`  entry id: ${failure.entry_id}`);
  if (failure.block_no !== null) lines.push(`  block: ${failure.block_no}`);
  if (failure.key_id !== null) lines.push(`  key: ${failure.key_id}`);
  return lines.join('\n');
}

function parseArgs(argv) {
  const options = { file: null, rootKey: null, anchorsFile: null, json: false, help: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--root-key' || arg === '--anchors') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value.`);
      if (arg === '--root-key') options.rootKey = value;
      else options.anchorsFile = value;
      index += 1;
    } else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}.`);
    else if (options.file === null) options.file = arg;
    else throw new Error('Give one bundle file.');
  }
  return options;
}

function readJson(path, label) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`Could not read the ${label} at ${path}.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The ${label} at ${path} is not valid JSON.`);
  }
}

function readAnchors(path) {
  const anchors = readJson(path, 'anchors file');
  const valid =
    Array.isArray(anchors) &&
    anchors.every(
      (anchor) =>
        anchor !== null &&
        typeof anchor === 'object' &&
        isCount(anchor.block_no, 1) &&
        isHash(anchor.hash),
    );
  if (!valid) throw new Error('The anchors file must be a list of { "block_no", "hash" }.');
  return anchors;
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.file === null) {
    console.error(USAGE);
    return 2;
  }
  let bundle;
  let anchors = [];
  try {
    bundle = readJson(options.file, 'bundle');
    if (options.anchorsFile) anchors = readAnchors(options.anchorsFile);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  const result = await verifyBundle(bundle, { rootKey: options.rootKey, anchors });
  console.log(options.json ? JSON.stringify(result, null, 2) : describe(result));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
