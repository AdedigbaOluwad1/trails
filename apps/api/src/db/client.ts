import { drizzle } from 'drizzle-orm/d1';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import * as schema from './schema';

export type Db = BaseSQLiteDatabase<'sync' | 'async', unknown, typeof schema>;

export function createDb(d1: D1Database): Db {
  return drizzle(d1, { schema });
}
