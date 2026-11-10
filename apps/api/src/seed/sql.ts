import { drizzle } from 'drizzle-orm/sqlite-proxy';
import type { Db } from '../db/client';
import * as schema from '../db/schema';
import { generateSeed, type SeedOptions } from './generator';
import { insertSeed } from './insert';

function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function inline(sql: string, params: unknown[]): string {
  let index = 0;
  return `${sql.replace(/\?/g, () => literal(params[index++]))};`;
}

export async function renderSeedSql(
  options: SeedOptions & { includeTeam?: boolean } = {},
): Promise<string> {
  const statements: string[] = [];
  const db = drizzle(
    async (sql, params) => {
      statements.push(inline(sql, params));
      return { rows: [] };
    },
    async (queries) => {
      for (const query of queries) statements.push(inline(query.sql, query.params));
      return queries.map(() => ({ rows: [] }));
    },
    { schema },
  );
  const data = generateSeed(options);
  if (!options.includeTeam) {
    data.staff = [];
    data.accessEvents = [];
  }
  await insertSeed(db as unknown as Db, data);
  return `${statements.join('\n')}\n`;
}
