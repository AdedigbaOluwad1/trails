import { z } from '@hono/zod-openapi';
import { AI_PROFILE_KINDS, type AiProfileKind } from '@trails/shared';
import type { AppEnv } from '../env';
import type { LLMProvider } from './provider';
import { createOpenAiCompatibleProvider } from './providers/openai-compatible';
import { assertSealedEndpoint } from '../security/egress';

const profileSchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(AI_PROFILE_KINDS),
  base_url: z.string().min(1),
  model: z.string().min(1),
  extra_body: z.record(z.string(), z.unknown()).optional(),
  timeout_ms: z.number().int().min(1000).max(900_000).optional(),
});

export type AiProfile = z.infer<typeof profileSchema>;

export interface PublicAiProfile {
  name: string;
  label: string;
  kind: AiProfileKind;
  model: string;
  endpoint: string;
  active: boolean;
}

const MASK = '••••••';

export function maskEndpoint(baseUrl: string): string {
  let host: string;
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    return MASK;
  }
  const labels = host.split('.');
  if (labels.length < 2 || labels.every((label) => /^\d+$/.test(label))) {
    return `${MASK}.${labels[labels.length - 1] ?? ''}`;
  }
  if (labels.length === 2) return `${MASK}.${labels[1]}`;
  return [labels[0], MASK, labels[labels.length - 1]].join('.');
}

export function parseProfiles(json: string | undefined): AiProfile[] {
  if (!json) return [];
  try {
    const parsed = z.array(profileSchema).safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function toPublicProfiles(profiles: AiProfile[], activeName: string): PublicAiProfile[] {
  return profiles.map(({ name, label, kind, model, base_url }) => ({
    name,
    label,
    kind,
    model,
    endpoint: maskEndpoint(base_url),
    active: name === activeName,
  }));
}

export function profileKind(json: string | undefined, name: string): AiProfileKind | null {
  return parseProfiles(json).find((p) => p.name === name)?.kind ?? null;
}

export class ProfileNotFoundError extends Error {
  constructor(readonly profileName: string) {
    super(`AI profile "${profileName}" is not configured`);
    this.name = 'ProfileNotFoundError';
  }
}

export function apiKeyEnvName(profileName: string): `AI_KEY_${string}` {
  return `AI_KEY_${profileName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

export interface ResolvedProfile {
  profile: AiProfile;
  apiKey?: string;
  gatewayToken?: string;
}

export function resolveProfile(env: AppEnv, name: string): ResolvedProfile {
  const profile = parseProfiles(env.AI_PROFILES).find((p) => p.name === name);
  if (!profile) throw new ProfileNotFoundError(name);
  assertSealedEndpoint(profile.base_url);
  const apiKey = env[apiKeyEnvName(name)] || undefined;
  const gatewayToken =
    profile.kind === 'hosted' ? env.AI_GATEWAY_AUTH_TOKEN || undefined : undefined;
  return { profile, apiKey, gatewayToken };
}

export function createProvider(
  resolved: ResolvedProfile,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): LLMProvider {
  return createOpenAiCompatibleProvider({
    baseUrl: resolved.profile.base_url,
    model: resolved.profile.model,
    apiKey: resolved.apiKey,
    gatewayToken: resolved.gatewayToken,
    extraBody: resolved.profile.extra_body,
    timeoutMs: resolved.profile.timeout_ms,
    ...options,
  });
}

export async function getActiveProvider(
  env: AppEnv,
  activeName: string,
  options: { fetch?: typeof fetch } = {},
) {
  const resolved = resolveProfile(env, activeName);
  return { profile: resolved.profile, provider: createProvider(resolved, options) };
}
