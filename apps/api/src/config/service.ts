import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { listConfigRows, upsertConfigRow } from '../db/repos/config';
import {
  CONFIG_SCHEMAS,
  configDefaults,
  isConfigKey,
  type ConfigKey,
  type ConfigValues,
} from './keys';

export const CONFIG_CACHE_KEY = 'config:all';

export function configCacheKey(scope: Scope) {
  return `${CONFIG_CACHE_KEY}:${scope.workspaceId}`;
}
export const CONFIG_CACHE_FRESH_MS = 30_000;
const KV_MIN_TTL_SECONDS = 60;

export class ConfigValidationError extends Error {
  constructor(readonly issues: { key: string; message: string }[]) {
    super('Invalid configuration');
  }
}

interface CachedConfig {
  cachedAt: number;
  values: ConfigValues;
}

export interface ConfigServiceOptions {
  db: Db;
  scope: Scope;
  kv: KVNamespace;
  aiActiveProfileFallback: string;
  now?: () => number;
}

export class ConfigService {
  private readonly now: () => number;

  constructor(private readonly opts: ConfigServiceOptions) {
    this.now = opts.now ?? Date.now;
  }

  async getAll(): Promise<ConfigValues> {
    const cached = await this.opts.kv.get<CachedConfig>(configCacheKey(this.opts.scope), 'json');
    if (cached && this.now() - cached.cachedAt < CONFIG_CACHE_FRESH_MS) return cached.values;

    const values = await this.load();
    const payload: CachedConfig = { cachedAt: this.now(), values };
    await this.opts.kv.put(configCacheKey(this.opts.scope), JSON.stringify(payload), {
      expirationTtl: KV_MIN_TTL_SECONDS,
    });
    return values;
  }

  async get<K extends ConfigKey>(key: K): Promise<ConfigValues[K]> {
    return (await this.getAll())[key];
  }

  async update(partial: Record<string, unknown>, updatedBy: string): Promise<ConfigValues> {
    const issues: { key: string; message: string }[] = [];
    const accepted: [ConfigKey, unknown][] = [];

    for (const [key, raw] of Object.entries(partial)) {
      if (!isConfigKey(key)) {
        issues.push({ key, message: 'Unknown config key' });
        continue;
      }
      const parsed = CONFIG_SCHEMAS[key].safeParse(raw);
      if (parsed.success) accepted.push([key, parsed.data]);
      else issues.push({ key, message: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    if (issues.length > 0) throw new ConfigValidationError(issues);

    const updatedAt = this.now();
    for (const [key, value] of accepted) {
      await upsertConfigRow(this.opts.db, this.opts.scope, {
        key,
        valueJson: JSON.stringify(value),
        updatedAt,
        updatedBy,
      });
    }
    await this.opts.kv.delete(configCacheKey(this.opts.scope));
    return this.getAll();
  }

  private async load(): Promise<ConfigValues> {
    const values = configDefaults(this.opts.aiActiveProfileFallback);
    const target = values as Record<ConfigKey, unknown>;
    for (const row of await listConfigRows(this.opts.db, this.opts.scope)) {
      if (!isConfigKey(row.key)) continue;
      try {
        const parsed = CONFIG_SCHEMAS[row.key].safeParse(JSON.parse(row.valueJson));
        if (parsed.success) target[row.key] = parsed.data;
      } catch {
        continue;
      }
    }
    return values;
  }
}
