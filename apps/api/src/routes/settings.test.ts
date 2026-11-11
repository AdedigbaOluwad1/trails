import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { staff, webhookDeliveries } from '../db/schema';
import type { AppEnv } from '../env';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const MASTER = 'a-master-key-that-is-at-least-32-characters-long';
const PROFILES = JSON.stringify([
  {
    name: 'hosted',
    label: 'Hosted',
    kind: 'hosted',
    base_url: 'https://gateway.example/v1',
    model: 'm1',
  },
  {
    name: 'onprem',
    label: 'On-premise',
    kind: 'onprem',
    base_url: 'http://localhost:11434/v1',
    model: 'm2',
  },
]);

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

function person(id: string, staffId: string, role: 'admin' | 'analyst') {
  return {
    id,
    staffId,
    name: id,
    email: `${id}@bank.example`,
    role,
    status: 'active' as const,
    lastSignInAt: 1,
    invitedBy: null,
    createdAt: 1,
  };
}

async function seedStaff(extraAdmin: boolean) {
  await db
    .insert(staff)
    .values([
      person('ada', '100001', 'admin'),
      person('tunde', '100003', 'analyst'),
      ...(extraAdmin ? [person('chidi', '100002', 'admin')] : []),
    ]);
}

const kv = createFakeKv();

function call(method: string, path: string, body?: unknown, as = '100001') {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: kv.kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: PROFILES,
    AI_ACTIVE_PROFILE: 'hosted',
    SECRETS_MASTER_KEY: MASTER,
  } as unknown as AppEnv;
  return createApp({ db }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'content-type': 'application/json', 'x-dev-user': as },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());
const ledgerKinds = () =>
  (
    sqlite
      .prepare("select kind from ledger_entries where kind != 'system' order by ws_seq")
      .all() as { kind: string }[]
  ).map((r) => r.kind);

beforeEach(() => {
  ({ db, sqlite } = createTestDb());
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('safety settings', () => {
  it('reads the defaults and refuses non-admins', async () => {
    await seedStaff(false);
    const body = await json(await call('GET', '/settings/safety'));
    expect(body).toMatchObject({
      auto_resolve_enabled: false,
      auto_execute_enabled: false,
      shadow_mode: true,
      kill_switch: false,
      daily_amount_cap_minor: null,
      admin_count: 1,
      pending_changes: [],
    });
    expect((await call('GET', '/settings/safety', undefined, '100003')).status).toBe(403);
  });

  it('applies shadow mode, kill switch and caps at once and writes a ledger entry', async () => {
    await seedStaff(false);
    const res = await call('PATCH', '/settings/safety', {
      shadow_mode: false,
      kill_switch: true,
      daily_amount_cap_minor: 5_000_000,
      daily_action_limit: 40,
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      shadow_mode: false,
      kill_switch: true,
      daily_amount_cap_minor: 5_000_000,
      daily_action_limit: 40,
    });
    expect(ledgerKinds()).toEqual(['config_change']);
    expect((await call('PATCH', '/settings/safety', { auto_resolve_enabled: true })).status).toBe(
      400,
    );
  });

  it('applies a proposal at once in a single-admin workspace', async () => {
    await seedStaff(false);
    const res = await call('POST', '/settings/safety/proposals', {
      switch: 'auto_resolve_enabled',
      value: true,
      reason: 'Pilot is ready for it',
    });
    expect(res.status).toBe(201);
    const after = await json(await call('GET', '/settings/safety'));
    expect(after.auto_resolve_enabled).toBe(true);
    expect(after.pending_changes).toEqual([]);
    expect(ledgerKinds()).toEqual(['config_change']);
  });

  it('needs a different admin to confirm when there are several', async () => {
    await seedStaff(true);
    const proposed = await json(
      await call('POST', '/settings/safety/proposals', {
        switch: 'auto_execute_enabled',
        value: true,
        reason: 'Pilot is ready for it',
      }),
    );
    expect(proposed.proposed_by).toBe('ada@bank.example');
    const pending = await json(await call('GET', '/settings/safety'));
    expect(pending.auto_execute_enabled).toBe(false);
    expect(pending.pending_changes).toHaveLength(1);
    expect(pending.admin_count).toBe(2);

    const duplicate = await call('POST', '/settings/safety/proposals', {
      switch: 'auto_execute_enabled',
      value: true,
      reason: 'Pilot is ready for it',
    });
    expect(duplicate.status).toBe(409);

    const self = await call('POST', `/settings/safety/proposals/${proposed.id}/confirm`);
    expect(self.status).toBe(409);

    const ok = await call(
      'POST',
      `/settings/safety/proposals/${proposed.id}/confirm`,
      undefined,
      '100002',
    );
    expect(ok.status).toBe(200);
    const done = await json(ok);
    expect(done.auto_execute_enabled).toBe(true);
    expect(done.pending_changes).toEqual([]);
    expect(ledgerKinds()).toEqual(['config_change', 'config_change']);

    const again = await call(
      'POST',
      `/settings/safety/proposals/${proposed.id}/confirm`,
      undefined,
      '100002',
    );
    expect(again.status).toBe(404);
  });

  it('withdraws a pending proposal and disables without confirmation', async () => {
    await seedStaff(true);
    const proposed = await json(
      await call('POST', '/settings/safety/proposals', {
        switch: 'auto_resolve_enabled',
        value: true,
        reason: 'Pilot is ready for it',
      }),
    );
    expect((await call('DELETE', `/settings/safety/proposals/${proposed.id}`)).status).toBe(204);
    expect((await call('DELETE', `/settings/safety/proposals/${proposed.id}`)).status).toBe(404);
    const state = await json(await call('GET', '/settings/safety'));
    expect(state.pending_changes).toEqual([]);
    expect(state.auto_resolve_enabled).toBe(false);

    sqlite.prepare("update workspaces set auto_resolve_enabled = 1 where id = 'ws_demo'").run();
    const off = await call('POST', '/settings/safety/proposals', {
      switch: 'auto_resolve_enabled',
      value: false,
      reason: 'Turning it back off',
    });
    expect(off.status).toBe(201);
    expect((await json(await call('GET', '/settings/safety'))).auto_resolve_enabled).toBe(false);
  });
});

describe('webhooks', () => {
  const create = (name = 'Core banking') =>
    call('POST', '/settings/webhooks', {
      name,
      url: 'https://bank.example/hooks',
      events: ['case.decided', 'action.sent'],
    });

  it('creates once with a sealed secret shown a single time', async () => {
    await seedStaff(false);
    const res = await create();
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.signing_secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(body.endpoint).toMatchObject({
      name: 'Core banking',
      status: 'active',
      last_delivery_at: null,
    });
    const stored = sqlite.prepare('select secret_ciphertext from webhook_endpoints').get() as {
      secret_ciphertext: string;
    };
    expect(stored.secret_ciphertext).not.toContain(body.signing_secret);
    const list = await call('GET', '/settings/webhooks');
    expect(JSON.stringify(await json(list))).not.toContain('whsec_');
    expect((await create()).status).toBe(409);
    expect(ledgerKinds()).toEqual(['config_change']);
  });

  it('rejects non-https URLs and non-admins', async () => {
    await seedStaff(false);
    const bad = await call('POST', '/settings/webhooks', {
      name: 'Plain',
      url: 'http://bank.example/hooks',
      events: ['case.decided'],
    });
    expect(bad.status).toBe(400);
    expect((await call('GET', '/settings/webhooks', undefined, '100003')).status).toBe(403);
  });

  it('updates, lists deliveries and deletes', async () => {
    await seedStaff(false);
    const { endpoint } = await json(await create());
    const patched = await call('PATCH', `/settings/webhooks/${endpoint.id}`, {
      status: 'disabled',
      events: ['ledger.sealed'],
    });
    expect(await json(patched)).toMatchObject({ status: 'disabled', events: ['ledger.sealed'] });

    await db.insert(webhookDeliveries).values([
      {
        id: 'wdl_1',
        workspaceId: 'ws_demo',
        endpointId: endpoint.id,
        eventId: 'evt_1',
        eventType: 'ledger.sealed',
        payloadJson: '{}',
        status: 'failed',
        attempts: 3,
        lastStatusCode: 500,
        createdAt: 10,
        updatedAt: 20,
      },
      {
        id: 'wdl_2',
        workspaceId: 'ws_demo',
        endpointId: endpoint.id,
        eventId: 'evt_2',
        eventType: 'ledger.sealed',
        payloadJson: '{}',
        status: 'delivered',
        attempts: 1,
        lastStatusCode: 200,
        createdAt: 30,
        updatedAt: 35,
        deliveredAt: 35,
      },
    ]);
    const deliveries = await json(
      await call('GET', `/settings/webhooks/${endpoint.id}/deliveries`),
    );
    expect(deliveries.items.map((d: { id: string }) => d.id)).toEqual(['wdl_2', 'wdl_1']);
    expect(deliveries.items[1]).toMatchObject({ attempt: 3, status: 500, ok: false });
    const listed = await json(await call('GET', '/settings/webhooks'));
    expect(listed.items[0]).toMatchObject({ last_delivery_at: 35, last_delivery_ok: true });

    expect((await call('DELETE', `/settings/webhooks/${endpoint.id}`)).status).toBe(204);
    expect((await call('DELETE', `/settings/webhooks/${endpoint.id}`)).status).toBe(404);
    expect((await call('GET', `/settings/webhooks/${endpoint.id}/deliveries`)).status).toBe(404);
    expect(
      (await call('PATCH', '/settings/webhooks/whk_missing', { status: 'active' })).status,
    ).toBe(404);
  });
});

describe('model profile', () => {
  it('reads and switches the active profile, and rejects unknown ones', async () => {
    await seedStaff(false);
    expect(await json(await call('GET', '/settings/model-profile'))).toEqual({
      active_profile: 'hosted',
    });
    const res = await call('PUT', '/settings/model-profile', { active_profile: 'onprem' });
    expect(await json(res)).toEqual({ active_profile: 'onprem' });
    kv.store.clear();
    expect(await json(await call('GET', '/settings/model-profile'))).toEqual({
      active_profile: 'onprem',
    });
    expect(ledgerKinds()).toEqual(['config_change']);
    expect((await call('PUT', '/settings/model-profile', { active_profile: 'nope' })).status).toBe(
      404,
    );
    expect(
      (await call('PUT', '/settings/model-profile', { active_profile: 'hosted' }, '100003')).status,
    ).toBe(403);
  });
});

describe('break glass', () => {
  const NOW = Date.now();

  function addCase(id: string) {
    sqlite.pragma('foreign_keys = OFF');
    sqlite
      .prepare(
        `insert into cases (id, workspace_id, case_type_id, case_type_version_id, intake_json, state, due_at, created_at, updated_at)
         values (?, 'ws_demo', 'ct_1', 'ctv_1', '{}', 'queued', ?, ?, ?)`,
      )
      .run(id, NOW, NOW, NOW);
  }

  const grant = (cases = ['cas_1']) =>
    call('POST', '/settings/break-glass', {
      operator_email: 'Ops@platform.example',
      case_ids: cases,
      reason: 'Investigating a reported mismatch',
      duration_minutes: 30,
    });

  it('grants time-boxed access to existing cases and records it', async () => {
    await seedStaff(false);
    addCase('cas_1');
    const res = await grant();
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({
      operator_email: 'ops@platform.example',
      case_ids: ['cas_1'],
      status: 'active',
      requested_by: 'ada@bank.example',
      reads: 0,
    });
    expect(body.expires_at - body.starts_at).toBe(30 * 60_000);
    expect((await json(await call('GET', '/settings/break-glass'))).items).toHaveLength(1);
    expect(ledgerKinds()).toEqual(['break_glass_grant']);
    expect((await grant(['cas_missing'])).status).toBe(404);
    expect((await call('GET', '/settings/break-glass', undefined, '100003')).status).toBe(403);
  });

  it('revokes once and then conflicts', async () => {
    await seedStaff(false);
    addCase('cas_1');
    const { id } = await json(await grant());
    const res = await call('POST', `/settings/break-glass/${id}/revoke`);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: 'revoked' });
    expect((await call('POST', `/settings/break-glass/${id}/revoke`)).status).toBe(409);
    expect((await call('POST', '/settings/break-glass/bgg_missing/revoke')).status).toBe(404);
    expect(ledgerKinds()).toEqual(['break_glass_grant', 'break_glass_grant']);
  });
});
