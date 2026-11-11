import { describe, expect, it } from 'vitest';
import { createPaystack } from './app';

const KEY = 'sk_test_x';
const NOW = Date.UTC(2026, 10, 11, 12);
interface Ledger {
  summary: { has_debit: boolean; has_credit_or_reversal: boolean };
  entries: { entry_type: string }[];
}

const auth = { authorization: `Bearer ${KEY}` };

async function hmac(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function setup(fetchImpl?: typeof fetch) {
  const app = createPaystack({ secretKey: KEY, now: () => NOW, fetch: fetchImpl });
  const get = async <T = Record<string, unknown>>(
    path: string,
    headers: Record<string, string> = auth,
  ) => {
    const res = await app.fetch(new Request(`http://ps.test${path}`, { headers }));
    return { status: res.status, body: (await res.json()) as T };
  };
  return { app, get };
}

describe('paystack simulator', () => {
  it('seeds failed disputes across the scenarios', () => {
    const { app } = setup();
    const scenarios = new Set(app.world().disputes.map((d) => d.scenario));
    expect(scenarios).toEqual(
      new Set([
        'debited_but_failed',
        'duplicate_charge',
        'refund_not_received',
        'unauthorised',
        'legitimate',
      ]),
    );
    expect(app.world().disputes.length).toBe(12);
  });

  it('needs the secret key and the owning customer', async () => {
    const { app, get } = setup();
    const d = app.world().disputes[0]!;
    expect((await get(`/transactions/${d.transaction}?customer=${d.customer}`, {})).status).toBe(
      401,
    );
    expect((await get(`/transactions/${d.transaction}?customer=CUS_0099`)).status).toBe(404);
    const ok = await get(`/transactions/${d.transaction}?customer=${d.customer}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'failed', amount_minor: d.amount_minor });
  });

  it('shows a debit with no reversal for a failed charge', async () => {
    const { app, get } = setup();
    const d = app.world().disputes.find((x) => x.scenario === 'debited_but_failed')!;
    const ledger = await get<Ledger>(
      `/transactions/${d.transaction}/ledger?customer=${d.customer}`,
    );
    expect(ledger.body.summary).toEqual({ has_debit: true, has_credit_or_reversal: false });
    const settlement = await get<{ status: string }>(
      `/transactions/${d.transaction}/settlement?customer=${d.customer}`,
    );
    expect(settlement.body.status).toBe('failed');
  });

  it('finds the duplicate within the window', async () => {
    const { app, get } = setup();
    const d = app.world().disputes.find((x) => x.scenario === 'duplicate_charge')!;
    const related = await get<{ related: Record<string, unknown>[] }>(
      `/transactions/${d.transaction}/related?customer=${d.customer}&window_minutes=10`,
    );
    expect(related.body.related[0]).toMatchObject({
      same_amount: true,
      same_merchant: true,
      relation: 'before',
    });
  });

  it('applies a signed action once and shows the money returned', async () => {
    const { app, get } = setup();
    const d = app.world().disputes[0]!;
    await app.fetch(
      new Request('http://ps.test/admin/trails', {
        method: 'POST',
        body: JSON.stringify({
          intake_url: 'http://t/in',
          intake_secret: 'a',
          actions_secret: 'whsec_x',
        }),
      }),
    );
    const raw = JSON.stringify({
      id: 'act_1',
      data: {
        action_key: 'post_refund_failed_charge',
        params: { transaction_id: d.transaction, amount_minor: d.amount_minor },
      },
    });
    const send = async (signature: string) =>
      app.fetch(
        new Request('http://ps.test/trails/actions', {
          method: 'POST',
          headers: { 'x-trails-signature': signature, 'idempotency-key': 'act_00000001' },
          body: raw,
        }),
      );
    expect((await send('sha256=bad')).status).toBe(401);
    const good = `sha256=${await hmac('whsec_x', raw)}`;
    expect((await send(good)).status).toBe(202);
    const replay = await send(good);
    expect(await replay.json()).toMatchObject({ replay: true });
    const ledger = await get<Ledger>(
      `/transactions/${d.transaction}/ledger?customer=${d.customer}`,
    );
    expect(ledger.body.summary.has_credit_or_reversal).toBe(true);
    expect(ledger.body.entries.filter((e) => e.entry_type === 'reversal')).toHaveLength(1);
  });

  it('sends disputes to Trails with a valid signature', async () => {
    const calls: { url: string; signature: string; body: string }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        signature: (init.headers as Record<string, string>)['x-trails-signature']!,
        body: String(init.body),
      });
      return Response.json({ id: 'cas_1' }, { status: 201 });
    }) as unknown as typeof fetch;
    const { app } = setup(fake);
    await app.fetch(
      new Request('http://ps.test/admin/trails', {
        method: 'POST',
        body: JSON.stringify({
          intake_url: 'http://t/in',
          intake_secret: 'whsec_in',
          actions_secret: 'b',
        }),
      }),
    );
    const res = await app.fetch(
      new Request('http://ps.test/admin/disputes/send', { method: 'POST', body: '{}' }),
    );
    const { results } = (await res.json()) as { results: { status: number; case_id: string }[] };
    expect(results).toHaveLength(12);
    expect(results[0]).toMatchObject({ status: 201, case_id: 'cas_1' });
    expect(calls[0]!.signature).toBe(`sha256=${await hmac('whsec_in', calls[0]!.body)}`);
  });

  it('serves a dashboard with the disputes', async () => {
    const { app } = setup();
    const res = await app.fetch(new Request('http://ps.test/'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const page = await res.text();
    expect(page).toContain('Disputes raised by customers');
    expect(page).toContain('Adaeze Okonkwo');
    expect(page).toContain('Not linked');
  });
});
