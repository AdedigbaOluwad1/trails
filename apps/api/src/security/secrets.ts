export interface SealedSecret {
  ciphertext: string;
  iv: string;
}

const IV_BYTES = 12;
const KEY_BITS = 256;
const MIN_MASTER_KEY_LENGTH = 32;
const HKDF_SALT = new TextEncoder().encode('trails.secrets.v1');

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class SecretsError extends Error {
  constructor(
    readonly code: 'not_configured' | 'decrypt_failed',
    message: string,
  ) {
    super(message);
    this.name = 'SecretsError';
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function deriveWorkspaceKey(
  masterKey: string | undefined,
  workspaceId: string,
): Promise<CryptoKey> {
  if (!masterKey || masterKey.length < MIN_MASTER_KEY_LENGTH) {
    throw new SecretsError(
      'not_configured',
      `SECRETS_MASTER_KEY must be set to at least ${MIN_MASTER_KEY_LENGTH} characters.`,
    );
  }
  if (!workspaceId) throw new SecretsError('not_configured', 'A workspace id is required.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(masterKey), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: HKDF_SALT,
      info: encoder.encode(`workspace:${workspaceId}`),
    },
    material,
    { name: 'AES-GCM', length: KEY_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function secretContext(workspaceId: string, recordId: string): string {
  return `${workspaceId}:${recordId}`;
}

export async function sealSecret(
  key: CryptoKey,
  plaintext: string,
  context: string,
): Promise<SealedSecret> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
    key,
    encoder.encode(plaintext),
  );
  return { ciphertext: toBase64Url(new Uint8Array(encrypted)), iv: toBase64Url(iv) };
}

export async function openSecret(
  key: CryptoKey,
  sealed: SealedSecret,
  context: string,
): Promise<string> {
  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(sealed.iv), additionalData: encoder.encode(context) },
      key,
      fromBase64Url(sealed.ciphertext),
    );
    return decoder.decode(decrypted);
  } catch {
    throw new SecretsError('decrypt_failed', 'The stored secret could not be decrypted.');
  }
}
