import { describe, expect, it } from 'vitest';
import type { PendingSafetyChange, SafetySettings } from '~/api/generated/model';
import { mockFetch } from './handlers';

const as = (identity: string) => ({ headers: { 'x-dev-user': identity } });
const post = (identity: string, body: unknown) => ({
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'x-dev-user': identity },
});

describe('two-admin safety confirmation', () => {
  it('needs a different admin to confirm', async () => {
    const proposal = await mockFetch<PendingSafetyChange>(
      '/api/v1/settings/safety/proposals',
      post('admin@acme.test', {
        switch: 'auto_execute_enabled',
        value: true,
        reason: 'Shadow log reviewed.',
      }),
    );
    const before = await mockFetch<SafetySettings>(
      '/api/v1/settings/safety',
      as('admin@acme.test'),
    );
    expect(before.auto_execute_enabled).toBe(false);
    expect(before.pending_changes.map((c) => c.id)).toContain(proposal.id);

    await expect(
      mockFetch(
        `/api/v1/settings/safety/proposals/${proposal.id}/confirm`,
        post('admin@acme.test', {}),
      ),
    ).rejects.toMatchObject({ status: 409 });

    const after = await mockFetch<SafetySettings>(
      `/api/v1/settings/safety/proposals/${proposal.id}/confirm`,
      post('admin2@acme.test', {}),
    );
    expect(after.auto_execute_enabled).toBe(true);
    expect(after.pending_changes).toEqual([]);
  });

  it('keeps safety settings away from analysts', async () => {
    await expect(
      mockFetch('/api/v1/settings/safety', as('analyst@acme.test')),
    ).rejects.toMatchObject({
      status: 403,
    });
  });
});
