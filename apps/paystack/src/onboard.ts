import { ACTION_ENDPOINT, CONNECTION, paystackCaseType, paystackTools } from './trailsConfig';

const TRAILS = process.env.TRAILS_URL ?? 'http://localhost:8787';
const PAYSTACK = process.env.PAYSTACK_URL ?? 'http://localhost:8790';
const OPERATOR = process.env.PLATFORM_OPERATOR ?? 'super@trails.local';
const ADMIN_EMAIL = process.env.PAYSTACK_ADMIN_EMAIL ?? 'admin@paystack.test';
const SECRET_KEY = process.env.PAYSTACK_SECRET_KEY ?? 'sk_test_paystack_sim_key';

async function api<T = Record<string, unknown>>(
  method: string,
  path: string,
  as: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await fetch(`${TRAILS}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-dev-user': as, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  const json = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, json };
}

function must<T>(label: string, res: { status: number; json: T }, ok = [200, 201]) {
  if (!ok.includes(res.status)) {
    throw new Error(`${label} failed (${res.status}): ${JSON.stringify(res.json)}`);
  }
  console.log(`ok  ${label}`);
  return res.json;
}

async function main() {
  const health = await fetch(`${PAYSTACK}/health`).catch(() => null);
  if (!health?.ok)
    throw new Error(`Paystack simulator is not running at ${PAYSTACK}. Run pnpm dev.`);

  const tenant = await api(
    'POST',
    '/platform/tenants',
    OPERATOR,
    {
      name: 'Paystack',
      slug: 'paystack',
      plan: 'pilot',
      region: 'ng',
      first_admin_email: ADMIN_EMAIL,
      first_admin_name: 'Paystack Admin',
    },
    { 'x-platform-mfa': '000000' },
  );
  if (tenant.status === 409) console.log('--  tenant already exists, continuing');
  else must('create tenant paystack', tenant);

  await api('GET', '/session', ADMIN_EMAIL);

  must(
    'turn shadow mode off',
    await api('PATCH', '/settings/safety', ADMIN_EMAIL, { shadow_mode: false }),
  );

  const host = new URL(PAYSTACK);
  const connection = await api('POST', '/connections', ADMIN_EMAIL, {
    name: CONNECTION,
    base_url: PAYSTACK,
    allowed_hosts: [host.hostname],
    auth_type: 'bearer',
    secret: SECRET_KEY,
  });
  if (connection.status === 409) console.log('--  connection already exists');
  else must('create connection', connection);

  for (const t of paystackTools) {
    const res = await api('POST', '/tools', ADMIN_EMAIL, t);
    if (res.status === 409) console.log(`--  tool ${t.definition.name} already exists`);
    else must(`create tool ${t.definition.name}`, res);
  }

  const caseType = await api('POST', '/case-types', ADMIN_EMAIL, { definition: paystackCaseType });
  if (caseType.status === 409) console.log('--  case type already exists');
  else must('create case type payment-dispute', caseType);

  const hook = must(
    'create action webhook',
    await api<{ signing_secret: string }>('POST', '/settings/webhooks', ADMIN_EMAIL, {
      name: ACTION_ENDPOINT,
      url: `${PAYSTACK}/trails/actions`,
      events: ['case.resolved'],
    }),
  );

  const intake = must(
    'create intake endpoint',
    await api<{ endpoint: { id: string }; signing_secret: string }>(
      'POST',
      '/intake-endpoints',
      ADMIN_EMAIL,
      {
        name: 'paystack-disputes',
        case_type: paystackCaseType.key,
        mapping: [
          { target: 'transaction_id', path: 'data.transaction' },
          { target: 'customer_id', path: 'data.customer' },
          { target: 'amount_minor', path: 'data.amount' },
          { target: 'reason_code', path: 'data.reason', default: 'other' },
          { target: 'customer_notes', path: 'data.notes' },
        ],
        idempotency_path: 'id',
      },
    ),
  );

  const link = await fetch(`${PAYSTACK}/admin/trails`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      intake_url: `${TRAILS}/api/v1/intake/${intake.endpoint.id}`,
      intake_secret: intake.signing_secret,
      actions_secret: hook.signing_secret,
    }),
  });
  if (!link.ok) throw new Error(`linking the simulator failed (${link.status})`);
  console.log('ok  linked Paystack to Trails');

  const sent = await fetch(`${PAYSTACK}/admin/disputes/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  const { results } = (await sent.json()) as { results: { id: string; status: number | null }[] };
  for (const r of results) console.log(`    ${r.id} -> ${r.status ?? 'network error'}`);
  console.log(`\nPaystack is onboarded. Log in as ${ADMIN_EMAIL} at the web app to see the cases.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
