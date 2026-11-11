import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { staff } from '../db/schema';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];

beforeEach(async () => {
  ({ db } = createTestDb());
  await db.insert(staff).values(
    (['admin', 'analyst', 'viewer'] as const).map((role, i) => ({
      id: `usr_s${i}`,
      workspaceId: 'ws_demo',
      staffId: `84000${i}`,
      name: role,
      email: `${role}@bank.example`,
      role,
      status: 'active' as const,
      createdAt: NOW,
      lastSignInAt: NOW,
    })),
  );
});

async function session(staffId: string) {
  const res = await createApp({ db }).request(
    '/api/v1/session',
    { headers: { 'x-dev-user': staffId } },
    {
      AUTH_MODE: 'dev',
      CACHE: createFakeKv().kv,
      EVIDENCE: createFakeR2().bucket,
      AI_PROFILES: '[]',
    } as unknown as AppEnv,
  );
  return { status: res.status, body: JSON.parse(await res.text()) };
}

describe('GET /session', () => {
  it('describes the signed-in admin with workspace permissions only', async () => {
    const { status, body } = await session('840000');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      plane: 'workspace',
      user: { id: '840000', role: 'admin', email: 'admin@bank.example' },
      workspace: { id: 'ws_demo', status: 'active' },
      mfa_verified: true,
    });
    expect(body.permissions).toContain('safety.manage');
    expect(body.permissions).toContain('case_types.manage');
    expect(body.permissions).not.toContain('actions.decide');
    expect(body.permissions).not.toContain('decisions.override');
    expect(body.permissions).not.toContain('values.reveal');
    expect(body.permissions.some((p: string) => p.startsWith('platform.'))).toBe(false);
  });

  it('maps viewers to support with only status permissions', async () => {
    const { body } = await session('840002');
    expect(body.user.role).toBe('support');
    expect(body.permissions).toEqual(
      expect.arrayContaining(['cases.view_status', 'cases.escalate_request']),
    );
    expect(body.permissions).not.toContain('cases.view_content');
    expect(body.permissions).not.toContain('ledger.view');
  });

  it('lets analysts decide actions but not manage settings', async () => {
    const { body } = await session('840001');
    expect(body.permissions).toContain('actions.decide');
    expect(body.permissions).not.toContain('safety.manage');
    expect(body.permissions).not.toContain('members.manage');
  });
});
