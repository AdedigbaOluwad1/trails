import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../env';
import {
  ProfileNotFoundError,
  apiKeyEnvName,
  createProvider,
  getActiveProvider,
  maskEndpoint,
  parseProfiles,
  resolveProfile,
  toPublicProfiles,
} from './profiles';

const profiles = [
  {
    name: 'hosted',
    label: 'Hosted',
    kind: 'hosted',
    base_url: 'https://gw.example/compat',
    model: 'openai/gpt',
  },
  {
    name: 'on-prem',
    label: 'On-premise',
    kind: 'onprem',
    base_url: 'http://localhost:11434/v1',
    model: 'qwen',
  },
];

const env = {
  AI_PROFILES: JSON.stringify(profiles),
  AI_KEY_HOSTED: 'sk-hosted',
  AI_KEY_ON_PREM: '',
  AI_GATEWAY_AUTH_TOKEN: 'gw-token',
} as unknown as AppEnv;

describe('profiles', () => {
  it('keeps extra_body from the profile and sends it with each request', async () => {
    const withExtra = JSON.stringify([
      {
        name: 'local',
        label: 'Local',
        kind: 'onprem',
        base_url: 'http://localhost:11434/v1',
        model: 'qwen3.6:latest',
        extra_body: { reasoning_effort: 'none' },
      },
    ]);
    expect(parseProfiles(withExtra)[0]!.extra_body).toEqual({ reasoning_effort: 'none' });
    expect(parseProfiles(env.AI_PROFILES)[0]!.extra_body).toBeUndefined();

    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
          status: 200,
        }),
    );
    const provider = createProvider(
      resolveProfile({ AI_PROFILES: withExtra } as unknown as AppEnv, 'local'),
      {
        fetch: fetchMock as unknown as typeof fetch,
      },
    );
    await provider.chat({ messages: [{ role: 'user', content: 'hi' }] });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      reasoning_effort: 'none',
      model: 'qwen3.6:latest',
    });
  });

  it('reads timeout_ms from the profile and rejects silly values', () => {
    const make = (timeout: unknown) =>
      JSON.stringify([
        {
          name: 'l',
          label: 'L',
          kind: 'onprem',
          base_url: 'http://x/v1',
          model: 'm',
          timeout_ms: timeout,
        },
      ]);
    expect(parseProfiles(make(180000))[0]!.timeout_ms).toBe(180000);
    expect(parseProfiles(make(10))).toEqual([]);
    expect(parseProfiles(make('slow'))).toEqual([]);
    expect(parseProfiles(make(5_000_000))).toEqual([]);
    expect(
      resolveProfile({ AI_PROFILES: make(180000) } as unknown as AppEnv, 'l').profile.timeout_ms,
    ).toBe(180000);
  });

  it('uses the profile timeout for requests', async () => {
    vi.useFakeTimers();
    try {
      const profiles = JSON.stringify([
        {
          name: 'l',
          label: 'L',
          kind: 'onprem',
          base_url: 'http://x/v1',
          model: 'm',
          timeout_ms: 120000,
        },
      ]);
      let aborted = false;
      const slowFetch = vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('aborted'));
            });
          }),
      );
      const provider = createProvider(
        resolveProfile({ AI_PROFILES: profiles } as unknown as AppEnv, 'l'),
        {
          fetch: slowFetch as unknown as typeof fetch,
        },
      );
      const pending = provider
        .chat({ messages: [{ role: 'user', content: 'hi' }] })
        .catch((e) => e);
      await vi.advanceTimersByTimeAsync(119_000);
      expect(aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(400_000);
      expect(((await pending) as Error).message).toContain('timed out after 120000 ms');
    } finally {
      vi.useRealTimers();
    }
  });

  it('never shows extra_body in the public profile list', () => {
    const profile = {
      name: 'l',
      label: 'L',
      kind: 'onprem' as const,
      base_url: 'http://x/v1',
      model: 'm',
      extra_body: { secret_flag: 1 },
    };
    expect(JSON.stringify(toPublicProfiles([profile], 'l'))).not.toContain('secret_flag');
  });

  it('builds the key variable name from the profile name', () => {
    expect(apiKeyEnvName('hosted')).toBe('AI_KEY_HOSTED');
    expect(apiKeyEnvName('on-prem')).toBe('AI_KEY_ON_PREM');
  });

  it('parses valid profiles and ignores malformed JSON or shapes', () => {
    expect(parseProfiles(env.AI_PROFILES)).toHaveLength(2);
    expect(parseProfiles('not json')).toEqual([]);
    expect(parseProfiles('[{"name":"x"}]')).toEqual([]);
    expect(parseProfiles(undefined)).toEqual([]);
  });

  it('resolves the key per profile and the gateway token only for hosted', () => {
    expect(resolveProfile(env, 'hosted')).toMatchObject({
      apiKey: 'sk-hosted',
      gatewayToken: 'gw-token',
    });
    const onprem = resolveProfile(env, 'on-prem');
    expect(onprem.apiKey).toBeUndefined();
    expect(onprem.gatewayToken).toBeUndefined();
  });

  it('throws for an unknown profile', () => {
    expect(() => resolveProfile(env, 'ghost')).toThrow(ProfileNotFoundError);
  });

  it('exposes public profiles without secrets', () => {
    const publicProfiles = toPublicProfiles(parseProfiles(env.AI_PROFILES), 'hosted');
    expect(publicProfiles[0]).toEqual({
      name: 'hosted',
      label: 'Hosted',
      kind: 'hosted',
      model: 'openai/gpt',
      endpoint: '••••••.example',
      active: true,
    });
    expect(JSON.stringify(publicProfiles)).not.toContain('gw.example');
  });

  it('masks all but the outer labels of an endpoint host', () => {
    expect(maskEndpoint('https://gateway.acme.example.com/v1')).toBe('gateway.••••••.com');
    expect(maskEndpoint('http://10.0.4.12:11434/v1')).toBe('••••••.12');
    expect(maskEndpoint('not a url')).toBe('••••••');
  });

  it('creates a provider that sends the right headers and URL', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
          status: 200,
        }),
    );
    const hosted = createProvider(resolveProfile(env, 'hosted'), {
      fetch: fetchMock as unknown as typeof fetch,
    });
    await hosted.chat({ messages: [{ role: 'user', content: 'hi' }] });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw.example/compat/chat/completions');
    expect(init.headers).toMatchObject({
      authorization: 'Bearer sk-hosted',
      'cf-aig-authorization': 'Bearer gw-token',
    });

    const { provider } = await getActiveProvider(env, 'on-prem', {
      fetch: fetchMock as unknown as typeof fetch,
    });
    await provider.chat({ messages: [{ role: 'user', content: 'hi' }] });
    const [, onpremInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(Object.keys(onpremInit.headers as object)).not.toContain('authorization');
    expect(Object.keys(onpremInit.headers as object)).not.toContain('cf-aig-authorization');
  });
});
