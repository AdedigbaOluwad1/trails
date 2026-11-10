import { describe, expect, it, vi } from 'vitest';
import { ProviderError, isParseError } from '../provider';
import { createOpenAiCompatibleProvider, parseToolArguments } from './openai-compatible';

type FetchFn = typeof fetch;

function completion(message: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ model: 'served-model', choices: [{ message }], ...extra }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function errorResponse(status: number, message = 'nope', headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error: { message } }), { status, headers });
}

function setup(responses: (Response | Error)[], extra: Record<string, unknown> = {}) {
  const queue = [...responses];
  const calls: { url: string; init: RequestInit; body: ReturnType<typeof JSON.parse> }[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      init: init ?? {},
      body: JSON.parse(String(init?.body ?? '{}')),
    });
    const next = queue.shift();
    if (!next) throw new Error('unexpected extra fetch');
    if (next instanceof Error) throw next;
    return next;
  });
  const sleeps: number[] = [];
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://llm.example/v1/',
    model: 'test-model',
    fetch: fetchMock as unknown as FetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...extra,
  });
  return { provider, calls, sleeps, fetchMock };
}

const hello = { messages: [{ role: 'user' as const, content: 'hi' }] };

describe('request building', () => {
  it('posts to {base_url}/chat/completions with bearer auth and default temperature', async () => {
    const { provider, calls } = setup([completion({ content: 'hello' })], { apiKey: 'sk-test' });
    await provider.chat(hello);
    expect(calls[0]!.url).toBe('https://llm.example/v1/chat/completions');
    expect(calls[0]!.init.method).toBe('POST');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-test');
    expect(headers['cf-aig-authorization']).toBeUndefined();
    expect(calls[0]!.body).toEqual({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.1,
    });
  });

  it('omits Authorization when there is no key (on-prem)', async () => {
    const { provider, calls } = setup([completion({ content: 'hello' })]);
    await provider.chat(hello);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain('authorization');
  });

  it('sends the AI Gateway token when configured', async () => {
    const { provider, calls } = setup([completion({ content: 'x' })], {
      apiKey: 'sk-test',
      gatewayToken: 'gw-token',
    });
    await provider.chat(hello);
    expect((calls[0]!.init.headers as Record<string, string>)['cf-aig-authorization']).toBe(
      'Bearer gw-token',
    );
  });

  it('maps tools and tool_choice to the function format', async () => {
    const tool = {
      name: 'get_ledger_entries',
      description: 'Ledger',
      parameters: { type: 'object', properties: {} },
    };
    const { provider, calls } = setup([completion({ content: 'a' }), completion({ content: 'b' })]);
    await provider.chat({
      ...hello,
      tools: [tool],
      tool_choice: 'auto',
      max_tokens: 50,
      temperature: 0,
    });
    await provider.chat({ ...hello, tools: [tool], tool_choice: { name: 'submit_decision' } });
    expect(calls[0]!.body.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'get_ledger_entries',
          description: 'Ledger',
          parameters: tool.parameters,
        },
      },
    ]);
    expect(calls[0]!.body).toMatchObject({ tool_choice: 'auto', max_tokens: 50, temperature: 0 });
    expect(calls[1]!.body.tool_choice).toEqual({
      type: 'function',
      function: { name: 'submit_decision' },
    });
  });

  it('omits tools and tool_choice when no tools are given', async () => {
    const { provider, calls } = setup([completion({ content: 'a' })]);
    await provider.chat({ ...hello, tools: [], tool_choice: 'auto' });
    expect(calls[0]!.body).not.toHaveProperty('tools');
    expect(calls[0]!.body).not.toHaveProperty('tool_choice');
  });

  it('serialises assistant tool calls and tool results', async () => {
    const { provider, calls } = setup([completion({ content: 'done' })]);
    await provider.chat({
      messages: [
        { role: 'user', content: 'go' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id: 'call_1', name: 'get_transaction', arguments: { transaction_id: 't' } },
          ],
        },
        { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
      ],
    });
    expect(calls[0]!.body.messages[1]).toEqual({
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'get_transaction', arguments: '{"transaction_id":"t"}' },
        },
      ],
    });
    expect(calls[0]!.body.messages[2]).toEqual({
      role: 'tool',
      tool_call_id: 'call_1',
      content: '{"ok":true}',
    });
  });

  it('sends an empty string, never null, as assistant content next to tool calls', async () => {
    const { provider, calls } = setup([completion({ content: 'done' })]);
    await provider.chat({
      messages: [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c', name: 'x', arguments: {} }] },
        { role: 'tool', tool_call_id: 'c', content: '{}' },
      ],
    });
    expect(calls[0]!.body.messages[1].content).toBe('');
  });
});

describe('extra request fields', () => {
  it('merges extra_body into the request without letting it override core fields', async () => {
    const { provider, calls } = setup([completion({ content: 'ok' })], {
      extraBody: {
        reasoning_effort: 'none',
        model: 'evil-model',
        messages: [],
        tools: [{ nope: true }],
        temperature: 9,
      },
    });
    await provider.chat({ ...hello, temperature: 0.3 });
    expect(calls[0]!.body).toMatchObject({
      reasoning_effort: 'none',
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.3,
    });
    expect(calls[0]!.body).not.toHaveProperty('tools');
  });
});

describe('response parsing', () => {
  it('returns content, usage and the served model name', async () => {
    const { provider } = setup([
      completion({ content: 'hello' }, { usage: { prompt_tokens: 12, completion_tokens: 3 } }),
    ]);
    expect(await provider.chat(hello)).toEqual({
      content: 'hello',
      tool_calls: [],
      usage: { input: 12, output: 3 },
      raw_model: 'served-model',
    });
  });

  it('parses tool calls and their JSON arguments', async () => {
    const { provider } = setup([
      completion({
        content: null,
        tool_calls: [
          {
            id: 'call_9',
            type: 'function',
            function: { name: 'get_transaction', arguments: '{"transaction_id":"txn_1"}' },
          },
          { type: 'function', function: { name: 'get_customer_profile', arguments: '{}' } },
        ],
      }),
    ]);
    const res = await provider.chat(hello);
    expect(res.content).toBeNull();
    expect(res.tool_calls).toEqual([
      { id: 'call_9', name: 'get_transaction', arguments: { transaction_id: 'txn_1' } },
      { id: 'call_1', name: 'get_customer_profile', arguments: {} },
    ]);
  });

  it('returns a parse-error marker for malformed arguments', async () => {
    const { provider } = setup([
      completion({
        tool_calls: [{ id: 'c', function: { name: 'submit_decision', arguments: '{"outcome": ' } }],
      }),
    ]);
    const call = (await provider.chat(hello)).tool_calls[0]!;
    expect(isParseError(call.arguments)).toBe(true);
    expect(call.arguments).toEqual({ __parse_error: true, raw: '{"outcome": ' });
  });

  it('rejects responses with no choices', async () => {
    const { provider } = setup([new Response(JSON.stringify({ choices: [] }), { status: 200 })]);
    await expect(provider.chat(hello)).rejects.toThrow(/unexpected response/);
  });
});

describe('parseToolArguments', () => {
  it('handles fences, objects, empty strings and undefined', () => {
    expect(parseToolArguments('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseToolArguments('```\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseToolArguments('  {"a":2}  ')).toEqual({ a: 2 });
    expect(parseToolArguments({ a: 3 })).toEqual({ a: 3 });
    expect(parseToolArguments('')).toEqual({});
    expect(parseToolArguments(undefined)).toEqual({});
    expect(isParseError(parseToolArguments('not json'))).toBe(true);
  });
});

describe('retries and failures', () => {
  it('retries a 429 with backoff and then succeeds', async () => {
    const { provider, fetchMock, sleeps } = setup([
      errorResponse(429, 'slow down'),
      completion({ content: 'ok' }),
    ]);
    expect((await provider.chat(hello)).content).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([500]);
  });

  it('uses exponential backoff and gives up after two retries on 5xx', async () => {
    const { provider, fetchMock, sleeps } = setup([
      errorResponse(503),
      errorResponse(502),
      errorResponse(500, 'still down'),
    ]);
    const error = await provider.chat(hello).catch((e) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.status).toBe(500);
    expect(error.message).toContain('still down');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it('honours Retry-After but caps it', async () => {
    const { provider, sleeps } = setup([
      errorResponse(429, 'x', { 'retry-after': '2' }),
      errorResponse(429, 'x', { 'retry-after': '600' }),
      completion({ content: 'ok' }),
    ]);
    await provider.chat(hello);
    expect(sleeps).toEqual([2000, 10_000]);
  });

  it('reads error messages from the {"errors":[...]} format used by Workers AI', async () => {
    const { provider } = setup([
      new Response(JSON.stringify({ errors: [{ message: 'Bad input: wrong type', code: 5006 }] }), {
        status: 400,
      }),
    ]);
    await expect(provider.chat(hello)).rejects.toThrow(
      'Provider returned 400: Bad input: wrong type',
    );
  });

  it('does not retry client errors', async () => {
    const { provider, fetchMock, sleeps } = setup([errorResponse(401, 'bad key')]);
    await expect(provider.chat(hello)).rejects.toMatchObject({ status: 401, retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it('retries network errors', async () => {
    const { provider, fetchMock } = setup([
      new Error('socket hang up'),
      completion({ content: 'ok' }),
    ]);
    expect((await provider.chat(hello)).content).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('times out hung requests, retrying before it fails', async () => {
    const fetchMock = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const sleeps: number[] = [];
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://llm.example/v1',
      model: 'm',
      fetch: fetchMock as unknown as FetchFn,
      timeoutMs: 10,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await expect(provider.chat(hello)).rejects.toThrow(/timed out after 10 ms/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toHaveLength(2);
  });

  it('never leaks the key or token in error messages', async () => {
    const { provider } = setup(
      [errorResponse(401, 'Incorrect API key provided: sk-secret-123 and gw-token-456')],
      { apiKey: 'sk-secret-123', gatewayToken: 'gw-token-456' },
    );
    const error = await provider.chat(hello).catch((e) => e);
    expect(error.message).not.toContain('sk-secret-123');
    expect(error.message).not.toContain('gw-token-456');
    expect(error.message).toContain('[redacted]');
  });
});
