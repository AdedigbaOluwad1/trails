import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerifyResult } from '~/api/generated/model';
import { BREAK_FLAG, mockFetch } from './handlers';

function stubFlag(value: string | null) {
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => (key === BREAK_FLAG ? value : null) },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('mock ledger', () => {
  const headers = { 'x-dev-user': 'analyst@acme.test' };

  it('verifies clean by default', async () => {
    stubFlag(null);
    const result = await mockFetch<VerifyResult>('/api/v1/ledger/verify', { headers });
    expect(result.ok).toBe(true);
    expect(result.first_break).toBeNull();
  });

  it('names the first broken entry when broken, and status stops reading as verified', async () => {
    stubFlag('1');
    const result = await mockFetch<VerifyResult>('/api/v1/ledger/verify', { headers });
    expect(result.ok).toBe(false);
    expect(result.first_break?.ws_seq).toBe(388);
    const status = await mockFetch<{ last_verification_ok: boolean }>('/api/v1/ledger/status', {
      headers,
    });
    expect(status.last_verification_ok).toBe(false);
  });
});
