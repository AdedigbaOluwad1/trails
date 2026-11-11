import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { createDemoBank, createDemoFetch } from '../demoBank/app';

export function fixtureFetch(db: Db, scope: Scope, now: () => number, next: typeof fetch = fetch) {
  return createDemoFetch(createDemoBank({ db, scope, now }), next);
}
