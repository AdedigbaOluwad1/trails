import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../db/schema';

const migrationsDir = join(import.meta.dirname, '..', 'db', 'migrations');

export function applyMigrations(sqlite: Database.Database) {
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    for (const stmt of readFileSync(join(migrationsDir, file), 'utf8').split(
      '--> statement-breakpoint',
    )) {
      if (stmt.trim()) sqlite.exec(stmt);
    }
  }
}

export function restoreFixtureWorkspace(sqlite: Database.Database) {
  sqlite.exec(
    `INSERT OR IGNORE INTO workspaces (id, name, slug, plan, region, status, auto_resolve_enabled, auto_execute_enabled, shadow_mode, created_at, updated_at) VALUES ('ws_demo', 'Demo bank', 'demo-bank', 'demo', 'ng', 'active', 0, 0, 1, 0, 0)`,
  );
}

export function createTestDb() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  restoreFixtureWorkspace(sqlite);
  return { sqlite, db: drizzle(sqlite, { schema }) };
}

export function createFakeKv() {
  const store = new Map<string, string>();
  const kv = {
    async get(key: string, type?: string) {
      const value = store.get(key);
      if (value === undefined) return null;
      return type === 'json' ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
  return { kv: kv as unknown as KVNamespace, store };
}

export function createFakeR2(initial: Record<string, unknown> = {}) {
  const store = new Map<string, string>(
    Object.entries(initial).map(([key, value]) => [key, JSON.stringify(value)]),
  );
  const bucket = {
    async get(key: string) {
      const value = store.get(key);
      return value === undefined ? null : { json: async () => JSON.parse(value) };
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, store };
}
