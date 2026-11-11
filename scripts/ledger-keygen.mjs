// Prints a new ledger signing key. Run: node scripts/ledger-keygen.mjs
// Store the private key as the Worker secret LEDGER_SIGNING_KEY. Keep the key id: it is the
// first key an auditor should expect when they check a proof bundle.
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const raw = publicKey.export({ format: 'jwk' }).x;
const publicHex = Buffer.from(raw, 'base64url').toString('hex');
const keyId = `key_${createHash('sha256').update(Buffer.from(publicHex, 'hex')).digest('hex').slice(0, 32)}`;

console.log(`key id:      ${keyId}`);
console.log(`public key:  ${publicHex}`);
console.log(
  `LEDGER_SIGNING_KEY=${privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')}`,
);
