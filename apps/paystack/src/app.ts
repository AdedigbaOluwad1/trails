import { buildWorld, type Dispute, type Transaction, type World } from './data';

export interface PaystackOptions {
  now?: () => number;
  secretKey: string;
  fetch?: typeof fetch;
}

interface TrailsLink {
  intake_url: string;
  intake_secret: string;
  actions_secret: string;
}

interface ReceivedAction {
  id: string;
  action_key: string;
  transaction: string;
  amount_minor: number;
  received_at: number;
  refund_reference: string;
}

const encoder = new TextEncoder();
const MIN = 60_000;

async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, '0')).join('');
}

function fail(status: number, code: string, message: string) {
  return Response.json({ status: false, error: { code, message } }, { status });
}

const html = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const naira = (minor: number) =>
  `₦${(minor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;

export function createPaystack(options: PaystackOptions) {
  const clock = () => (options.now ?? Date.now)();
  const send = options.fetch ?? fetch;
  let world: World = buildWorld(clock());
  let link: TrailsLink | null = null;
  const received = new Map<string, ReceivedAction>();
  const sent = new Map<string, { status: number | null; at: number }>();

  const customerOf = (code: string) => world.customers.find((c) => c.code === code);
  const transactionOf = (reference: string) =>
    world.transactions.find((t) => t.reference === reference);
  const merchantOf = (id: string) => world.merchants.find((m) => m.id === id);

  function owned(reference: string, customer: string | null): Transaction | null {
    const t = transactionOf(reference);
    return t && customer && t.customer === customer ? t : null;
  }

  function transactionView(t: Transaction) {
    const merchant = merchantOf(t.merchant);
    return {
      transaction_id: t.reference,
      reference: t.reference,
      type: 'payment',
      channel: t.channel,
      amount_minor: t.amount_minor,
      currency: 'NGN',
      status: t.status,
      gateway_response: t.gateway_response,
      merchant: merchant
        ? {
            merchant_id: merchant.id,
            name: merchant.name,
            category: merchant.category,
            flagged: merchant.flagged,
          }
        : null,
      city: t.city,
      ip_country: t.ip_country,
      card_last4: t.card_last4,
      created_at: t.created_at,
    };
  }

  async function sendDisputes(
    only?: string,
  ): Promise<{ id: string; status: number | null; case_id: string | null }[]> {
    if (!link) throw new Error('Trails is not linked yet.');
    const results: { id: string; status: number | null; case_id: string | null }[] = [];
    for (const d of world.disputes.filter((x) => !only || x.id === only)) {
      const raw = JSON.stringify({
        id: d.id,
        data: {
          transaction: d.transaction,
          customer: d.customer,
          amount: d.amount_minor,
          reason: d.reason,
          notes: d.notes,
        },
      });
      let status: number | null;
      let caseId: string | null = null;
      try {
        const res = await send(link.intake_url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-trails-signature': `sha256=${await hmacHex(link.intake_secret, raw)}`,
          },
          body: raw,
        });
        status = res.status;
        const body = (await res.json().catch(() => null)) as {
          id?: string;
          case_id?: string;
        } | null;
        caseId = body?.id ?? body?.case_id ?? null;
      } catch {
        status = null;
      }
      sent.set(d.id, { status, at: clock() });
      results.push({ id: d.id, status, case_id: caseId });
    }
    return results;
  }

  async function receiveAction(request: Request) {
    const raw = await request.text();
    if (!link) return fail(503, 'not_linked', 'Trails is not linked.');
    const header = request.headers.get('x-trails-signature') ?? '';
    const expected = `sha256=${await hmacHex(link.actions_secret, raw)}`;
    if (header !== expected) return fail(401, 'bad_signature', 'The signature did not match.');
    let event: {
      id?: string;
      data?: { action_id?: string; action_key?: string; params?: Record<string, unknown> };
    };
    try {
      event = JSON.parse(raw);
    } catch {
      return fail(400, 'invalid_json', 'The body is not valid JSON.');
    }
    const key = request.headers.get('idempotency-key') ?? event.id ?? '';
    if (!key) return fail(400, 'missing_idempotency_key', 'Send an idempotency key.');
    const existing = received.get(key);
    if (existing) {
      return Response.json(
        { received: true, replay: true, refund_reference: existing.refund_reference },
        { status: 202 },
      );
    }
    const params = event.data?.params ?? {};
    const reference = String(params.transaction_id ?? '');
    const amount = Number(params.amount_minor);
    const t = transactionOf(reference);
    if (!t || !Number.isInteger(amount) || amount <= 0 || amount > t.amount_minor) {
      return fail(422, 'invalid_action', 'Unknown transaction or invalid amount.');
    }
    const customer = customerOf(t.customer)!;
    const refundReference = `RFD_${key.slice(-8)}`;
    const at = clock();
    world.ledger.push({
      reference: t.reference,
      entry_type: t.status === 'failed' ? 'reversal' : 'refund',
      account_ref:
        world.ledger.find((l) => l.reference === t.reference)?.account_ref ?? customer.code,
      amount_minor: amount,
      posted_at: at,
    });
    const existingRefund = world.refunds.find((r) => r.transaction === t.reference);
    if (existingRefund) existingRefund.status = 'processed';
    else
      world.refunds.push({
        reference: refundReference,
        transaction: t.reference,
        amount_minor: amount,
        status: 'processed',
        created_at: at,
      });
    received.set(key, {
      id: key,
      action_key: String(event.data?.action_key ?? ''),
      transaction: t.reference,
      amount_minor: amount,
      received_at: at,
      refund_reference: refundReference,
    });
    return Response.json({ received: true, refund_reference: refundReference }, { status: 202 });
  }

  function dashboard() {
    const rows = world.disputes
      .map((d: Dispute) => {
        const t = transactionOf(d.transaction)!;
        const c = customerOf(d.customer)!;
        const push = sent.get(d.id);
        const refunded = world.ledger.some(
          (l) =>
            l.reference === d.transaction &&
            (l.entry_type === 'refund' || l.entry_type === 'reversal'),
        );
        return `<tr><td>${html(d.id)}</td><td>${html(c.name)}</td><td>${html(t.reference)}</td><td>${naira(d.amount_minor)}</td><td>${html(d.reason)}</td><td>${push ? `sent (${push.status ?? 'error'})` : 'not sent'}</td><td>${refunded ? 'money returned' : '—'}</td></tr>`;
      })
      .join('');
    const actions = [...received.values()]
      .map(
        (a) =>
          `<tr><td>${html(a.id)}</td><td>${html(a.action_key)}</td><td>${html(a.transaction)}</td><td>${naira(a.amount_minor)}</td><td>${html(a.refund_reference)}</td></tr>`,
      )
      .join('');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paystack (simulated client)</title><style>body{font:14px system-ui;margin:32px;color:#0b1f3a}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin:12px 0 28px}th,td{border-bottom:1px solid #e3e8ef;padding:8px;text-align:left}th{font-size:12px;color:#5b6b82}.pill{display:inline-block;padding:2px 8px;border-radius:99px;background:#eef2f7}</style></head><body><h1>Paystack <span class="pill">simulated client</span></h1><p>Linked to Trails: ${link ? 'yes' : 'no'}. ${world.transactions.length} transactions, ${world.disputes.length} disputes.</p><h2>Disputes raised by customers</h2><table><tr><th>Dispute</th><th>Customer</th><th>Transaction</th><th>Amount</th><th>Reason</th><th>Sent to Trails</th><th>Outcome</th></tr>${rows}</table><h2>Actions received from Trails</h2><table><tr><th>Action</th><th>Key</th><th>Transaction</th><th>Amount</th><th>Refund</th></tr>${actions || '<tr><td colspan="5">None yet.</td></tr>'}</table></body></html>`;
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (method === 'GET' && path === '/') {
      return new Response(dashboard(), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    if (method === 'GET' && path === '/health') return Response.json({ ok: true });

    if (path.startsWith('/admin/')) {
      if (method === 'POST' && path === '/admin/trails') {
        const body = (await request.json().catch(() => null)) as Partial<TrailsLink> | null;
        if (!body?.intake_url || !body.intake_secret || !body.actions_secret) {
          return fail(
            400,
            'invalid_body',
            'intake_url, intake_secret and actions_secret are required.',
          );
        }
        link = {
          intake_url: body.intake_url,
          intake_secret: body.intake_secret,
          actions_secret: body.actions_secret,
        };
        return Response.json({ linked: true });
      }
      if (method === 'POST' && path === '/admin/disputes/send') {
        const body = (await request.json().catch(() => ({}))) as { id?: string };
        try {
          return Response.json({ results: await sendDisputes(body.id) });
        } catch (error) {
          return fail(409, 'not_linked', error instanceof Error ? error.message : 'failed');
        }
      }
      if (method === 'POST' && path === '/admin/reset') {
        world = buildWorld(clock());
        received.clear();
        sent.clear();
        return Response.json({ reset: true });
      }
      if (method === 'GET' && path === '/admin/state') {
        return Response.json({
          linked: link !== null,
          disputes: world.disputes,
          actions: [...received.values()],
          sent: Object.fromEntries(sent),
        });
      }
      return fail(404, 'not_found', 'Route not found.');
    }

    if (method === 'POST' && path === '/trails/actions') return receiveAction(request);

    if (request.headers.get('authorization') !== `Bearer ${options.secretKey}`) {
      return fail(401, 'unauthorised', 'Invalid or missing secret key.');
    }
    if (method !== 'GET') return fail(405, 'method_not_allowed', 'Only GET is supported here.');

    const customerQuery = url.searchParams.get('customer');
    let m: RegExpMatchArray | null;

    if ((m = path.match(/^\/transactions\/([\w-]+)$/))) {
      const t = owned(m[1]!, customerQuery);
      return t
        ? Response.json(transactionView(t))
        : fail(404, 'not_found', 'Transaction not found.');
    }

    if ((m = path.match(/^\/transactions\/([\w-]+)\/ledger$/))) {
      const t = owned(m[1]!, customerQuery);
      if (!t) return fail(404, 'not_found', 'Transaction not found.');
      const entries = world.ledger.filter((l) => l.reference === t.reference);
      return Response.json({
        summary: {
          has_debit: entries.some((e) => e.entry_type === 'debit'),
          has_credit_or_reversal: entries.some((e) =>
            ['credit', 'reversal', 'refund'].includes(e.entry_type),
          ),
        },
        entries,
      });
    }

    if ((m = path.match(/^\/transactions\/([\w-]+)\/settlement$/))) {
      const t = owned(m[1]!, customerQuery);
      if (!t) return fail(404, 'not_found', 'Transaction not found.');
      const s = world.settlements.find((x) => x.reference === t.reference);
      return Response.json({
        status: s?.status ?? 'not_applicable',
        failure_reason: s?.failure_reason ?? null,
        settled_at: s?.settled_at ?? null,
        age_minutes: Math.floor((clock() - t.created_at) / MIN),
      });
    }

    if ((m = path.match(/^\/transactions\/([\w-]+)\/refund$/))) {
      const t = owned(m[1]!, customerQuery);
      if (!t) return fail(404, 'not_found', 'Transaction not found.');
      const r = world.refunds.find((x) => x.transaction === t.reference);
      return Response.json({
        has_refund: r !== undefined,
        status: r?.status ?? null,
        amount_minor: r?.amount_minor ?? null,
        created_at: r?.created_at ?? null,
      });
    }

    if ((m = path.match(/^\/transactions\/([\w-]+)\/device$/))) {
      const t = owned(m[1]!, customerQuery);
      if (!t) return fail(404, 'not_found', 'Transaction not found.');
      const c = customerOf(t.customer)!;
      const trusted = world.trusted_devices[c.code]?.includes(t.device_id) ?? false;
      return Response.json({
        device: { trusted },
        device_first_seen_within_24h: !trusted,
        transaction_city: t.city,
        home_city: c.home_city,
        city_matches_home: t.city === c.home_city,
        ip_country: t.ip_country,
      });
    }

    if ((m = path.match(/^\/transactions\/([\w-]+)\/related$/))) {
      const t = owned(m[1]!, customerQuery);
      if (!t) return fail(404, 'not_found', 'Transaction not found.');
      const windowMinutes = Math.min(
        1440,
        Number(url.searchParams.get('window_minutes') ?? 60) || 60,
      );
      const related = world.transactions
        .filter(
          (x) =>
            x.customer === t.customer &&
            x.reference !== t.reference &&
            Math.abs(x.created_at - t.created_at) <= windowMinutes * MIN,
        )
        .slice(0, 5)
        .map((x) => ({
          transaction_id: x.reference,
          amount_minor: x.amount_minor,
          status: x.status,
          same_amount: x.amount_minor === t.amount_minor,
          same_merchant: x.merchant === t.merchant,
          seconds_apart: Math.round(Math.abs(x.created_at - t.created_at) / 1000),
          relation: x.created_at < t.created_at ? 'before' : 'after',
        }));
      return Response.json({ related_count: related.length, related });
    }

    if ((m = path.match(/^\/customers\/([\w-]+)\/(profile|history)$/))) {
      const c = customerOf(m[1]!);
      if (!c || customerQuery !== c.code) return fail(404, 'not_found', 'Customer not found.');
      const txns = world.transactions
        .filter((t) => t.customer === c.code)
        .sort((a, b) => b.created_at - a.created_at);
      if (m[2] === 'history') {
        return Response.json({
          transactions: txns.slice(0, 8).map((t) => ({
            transaction_id: t.reference,
            amount_minor: t.amount_minor,
            merchant_name: merchantOf(t.merchant)?.name ?? null,
            channel: t.channel,
            city: t.city,
            status: t.status,
          })),
        });
      }
      const ok = txns
        .filter((t) => t.status === 'success')
        .map((t) => t.amount_minor)
        .sort((a, b) => a - b);
      return Response.json({
        segment: c.segment,
        risk_profile: c.risk_profile,
        account_age_days: Math.floor((clock() - c.created_at) / 86_400_000),
        home_city: c.home_city,
        dispute_count_90d: world.disputes.filter((d) => d.customer === c.code).length,
        typical_amount_minor: ok[Math.floor(ok.length / 2)] ?? 0,
        transactions_90d: txns.length,
        common_channels: ['card'],
      });
    }

    if ((m = path.match(/^\/merchants\/([\w-]+)$/))) {
      const merchant = merchantOf(m[1]!);
      if (!merchant) return fail(404, 'not_found', 'Merchant not found.');
      const prior = world.transactions.filter(
        (t) => t.customer === customerQuery && t.merchant === merchant.id && t.status === 'success',
      ).length;
      return Response.json({
        name: merchant.name,
        category: merchant.category,
        country: 'NG',
        dispute_rate_bps: merchant.dispute_rate_bps,
        flagged: merchant.flagged,
        customer_prior_purchase_count: prior,
      });
    }

    return fail(404, 'not_found', 'Route not found.');
  }

  return { fetch: handle, world: () => world };
}
