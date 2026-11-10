import { describe, expect, it } from 'vitest';
import { deriveWorkspaceKey, openSecret, sealSecret, secretContext, SecretsError } from './secrets';

const MASTER = 'a-master-key-that-is-at-least-32-characters-long';

describe('workspace secrets', () => {
  it('round-trips a secret', async () => {
    const key = await deriveWorkspaceKey(MASTER, 'ws_a');
    const context = secretContext('ws_a', 'con_1');
    const sealed = await sealSecret(key, 'sk_live_abc123', context);
    expect(await openSecret(key, sealed, context)).toBe('sk_live_abc123');
  });

  it('never stores the plaintext and never repeats a nonce', async () => {
    const key = await deriveWorkspaceKey(MASTER, 'ws_a');
    const context = secretContext('ws_a', 'con_1');
    const a = await sealSecret(key, 'same-secret', context);
    const b = await sealSecret(key, 'same-secret', context);
    expect(a.ciphertext).not.toContain('same-secret');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('keeps workspaces apart: another workspace key cannot open the secret', async () => {
    const keyA = await deriveWorkspaceKey(MASTER, 'ws_a');
    const keyB = await deriveWorkspaceKey(MASTER, 'ws_b');
    const context = secretContext('ws_a', 'con_1');
    const sealed = await sealSecret(keyA, 'sk_live_abc123', context);
    await expect(openSecret(keyB, sealed, context)).rejects.toMatchObject({
      code: 'decrypt_failed',
    });
  });

  it('derives the same key for the same workspace and master key', async () => {
    const first = await deriveWorkspaceKey(MASTER, 'ws_a');
    const second = await deriveWorkspaceKey(MASTER, 'ws_a');
    const context = secretContext('ws_a', 'con_1');
    const sealed = await sealSecret(first, 'value', context);
    expect(await openSecret(second, sealed, context)).toBe('value');
  });

  it('cannot be opened with a different master key', async () => {
    const key = await deriveWorkspaceKey(MASTER, 'ws_a');
    const other = await deriveWorkspaceKey(`${MASTER}-rotated`, 'ws_a');
    const context = secretContext('ws_a', 'con_1');
    const sealed = await sealSecret(key, 'value', context);
    await expect(openSecret(other, sealed, context)).rejects.toBeInstanceOf(SecretsError);
  });

  it('binds the ciphertext to its record: moving it to another connection fails', async () => {
    const key = await deriveWorkspaceKey(MASTER, 'ws_a');
    const sealed = await sealSecret(key, 'value', secretContext('ws_a', 'con_1'));
    await expect(openSecret(key, sealed, secretContext('ws_a', 'con_2'))).rejects.toMatchObject({
      code: 'decrypt_failed',
    });
    await expect(openSecret(key, sealed, secretContext('ws_b', 'con_1'))).rejects.toMatchObject({
      code: 'decrypt_failed',
    });
  });

  it('detects a changed ciphertext or nonce', async () => {
    const key = await deriveWorkspaceKey(MASTER, 'ws_a');
    const context = secretContext('ws_a', 'con_1');
    const sealed = await sealSecret(key, 'value', context);
    const flipped = `${sealed.ciphertext.slice(0, -2)}${sealed.ciphertext.endsWith('AA') ? 'BB' : 'AA'}`;
    await expect(openSecret(key, { ...sealed, ciphertext: flipped }, context)).rejects.toThrow();
    await expect(
      openSecret(
        key,
        { ...sealed, iv: sealed.iv.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) },
        context,
      ),
    ).rejects.toThrow();
    await expect(openSecret(key, { ciphertext: '', iv: '' }, context)).rejects.toThrow();
  });

  it('handles unicode and long secrets', async () => {
    const key = await deriveWorkspaceKey(MASTER, 'ws_a');
    const context = secretContext('ws_a', 'con_1');
    const value = `ключ-🔑-${'x'.repeat(3000)}`;
    expect(await openSecret(key, await sealSecret(key, value, context), context)).toBe(value);
  });

  it.each([undefined, '', 'too-short'])('refuses a missing or short master key (%s)', async (m) => {
    await expect(deriveWorkspaceKey(m, 'ws_a')).rejects.toMatchObject({ code: 'not_configured' });
  });

  it('refuses an empty workspace id', async () => {
    await expect(deriveWorkspaceKey(MASTER, '')).rejects.toMatchObject({ code: 'not_configured' });
  });

  it('produces keys that cannot be exported', async () => {
    const key = await deriveWorkspaceKey(MASTER, 'ws_a');
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });
});
