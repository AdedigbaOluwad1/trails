import { base64ToBytes, bytesToBase64, bytesToHex, hexToBytes, isHex } from './bytes';
import { isSha256Hex } from './canonical';

export const SIGNING_ALGORITHM = 'Ed25519';
export type SigningAlgorithm = typeof SIGNING_ALGORITHM;

const ALGORITHM = { name: SIGNING_ALGORITHM } as const;
const PUBLIC_KEY_BYTES = 32;
const SIGNATURE_BYTES = 64;

export class SigningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SigningError';
  }
}

export interface GeneratedSigningKey {
  privateKey: CryptoKey;
  privateKeyPkcs8: string;
  publicKey: string;
}

export function isPublicKeyHex(value: unknown): value is string {
  return isHex(value, PUBLIC_KEY_BYTES);
}

export function isSignatureHex(value: unknown): value is string {
  return isHex(value, SIGNATURE_BYTES);
}

export async function generateSigningKey(): Promise<GeneratedSigningKey> {
  const pair = (await crypto.subtle.generateKey(ALGORITHM, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const pkcs8 = (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer;
  const raw = (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer;
  return {
    privateKey: pair.privateKey,
    privateKeyPkcs8: bytesToBase64(new Uint8Array(pkcs8)),
    publicKey: bytesToHex(new Uint8Array(raw)),
  };
}

export async function importPrivateKey(pkcs8Base64: string): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey('pkcs8', base64ToBytes(pkcs8Base64), ALGORITHM, true, [
      'sign',
    ]);
  } catch {
    throw new SigningError('The signing key is not a PKCS8 Ed25519 private key.');
  }
}

export async function publicKeyOf(privateKey: CryptoKey): Promise<string> {
  const jwk = (await crypto.subtle.exportKey('jwk', privateKey)) as JsonWebKey;
  if (typeof jwk.x !== 'string') throw new SigningError('The private key has no public part.');
  return bytesToHex(base64ToBytes(jwk.x));
}

export async function signBytes(privateKey: CryptoKey, message: Uint8Array): Promise<string> {
  const signature = await crypto.subtle.sign(ALGORITHM, privateKey, new Uint8Array(message));
  return bytesToHex(new Uint8Array(signature));
}

export async function verifyBytes(
  publicKey: string,
  message: Uint8Array,
  signature: string,
): Promise<boolean> {
  if (!isPublicKeyHex(publicKey) || !isSignatureHex(signature)) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexToBytes(publicKey), ALGORITHM, false, [
      'verify',
    ]);
    return await crypto.subtle.verify(
      ALGORITHM,
      key,
      hexToBytes(signature),
      new Uint8Array(message),
    );
  } catch {
    return false;
  }
}

export function signHash(privateKey: CryptoKey, hash: string): Promise<string> {
  if (!isSha256Hex(hash)) throw new SigningError('Only a SHA-256 digest can be signed.');
  return signBytes(privateKey, hexToBytes(hash));
}

export async function verifyHashSignature(
  publicKey: string,
  hash: string,
  signature: string,
): Promise<boolean> {
  if (!isSha256Hex(hash)) return false;
  return verifyBytes(publicKey, hexToBytes(hash), signature);
}
