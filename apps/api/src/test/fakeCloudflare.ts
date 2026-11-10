interface State {
  d1: { uuid: string; name: string }[];
  kv: { id: string; title: string }[];
  buckets: { name: string }[];
  queues: { queue_id: string; queue_name: string }[];
}

export function createFakeCloudflare(
  options: { token?: string; failOn?: RegExp; initial?: Partial<State>; r2Disabled?: boolean } = {},
) {
  const token = options.token ?? 'good-token';
  const state: State = { d1: [], kv: [], buckets: [], queues: [], ...options.initial };
  const calls: { method: string; path: string; query: Record<string, string>; body: unknown }[] =
    [];
  let counter = 0;
  const id = (prefix: string) => `${prefix}-${++counter}`;

  const reply = (result: unknown, extra: Record<string, unknown> = {}, status = 200) =>
    new Response(JSON.stringify({ success: status < 400, errors: [], result, ...extra }), {
      status,
    });
  const fail = (status: number, message: string, code = 1000) =>
    new Response(JSON.stringify({ success: false, errors: [{ code, message }], result: null }), {
      status,
    });

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/client\/v4\/accounts\/[^/]+/, '');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const query = Object.fromEntries(url.searchParams);
    calls.push({ method, path, query, body });

    const headers = new Headers(init?.headers);
    if (headers.get('authorization') !== `Bearer ${token}`)
      return fail(403, 'Authentication error', 10000);
    if (options.failOn?.test(`${method} ${path}`)) return fail(500, 'Internal error', 7003);

    if (options.r2Disabled && path.startsWith('/r2/')) {
      return fail(403, 'Please enable R2 through the Cloudflare Dashboard.', 10042);
    }

    if (path === '/d1/database' && method === 'GET') {
      const items = state.d1.filter((db) => !query.name || db.name === query.name);
      return reply(items);
    }
    if (path === '/d1/database' && method === 'POST') {
      const row = { uuid: id('d1'), name: body.name };
      state.d1.push(row);
      return reply(row);
    }
    if (path === '/storage/kv/namespaces' && method === 'GET') {
      const page = Number(query.page ?? 1);
      const per = Number(query.per_page ?? 20);
      return reply(state.kv.slice((page - 1) * per, page * per));
    }
    if (path === '/storage/kv/namespaces' && method === 'POST') {
      const row = { id: id('kv'), title: body.title };
      state.kv.push(row);
      return reply(row);
    }
    if (path === '/r2/buckets' && method === 'GET') {
      const items = state.buckets.filter(
        (b) => !query.name_contains || b.name.includes(query.name_contains),
      );
      return reply({ buckets: items });
    }
    if (path === '/r2/buckets' && method === 'POST') {
      state.buckets.push({ name: body.name });
      return reply({ name: body.name });
    }
    if (path === '/queues' && method === 'GET') return reply(state.queues);
    if (path === '/queues' && method === 'POST') {
      const row = { queue_id: id('q'), queue_name: body.queue_name };
      state.queues.push(row);
      return reply(row);
    }
    return fail(404, `No route ${method} ${path}`, 7000);
  }) as typeof fetch;

  return { fetch: fetchImpl, state, calls };
}
