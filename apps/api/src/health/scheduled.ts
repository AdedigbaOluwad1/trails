import { createDemoBank, createDemoFetch } from '../demoBank/app';
import { createDb, type Db } from '../db/client';
import { scopeFor } from '../db/scope';
import { workspaces } from '../db/schema';
import type { AppEnv } from '../env';
import { probeDueTools } from './probe';

export interface ScheduledDeps {
  db?: Db;
  fetch?: typeof fetch;
  now?: () => number;
}

export async function runScheduledProbes(env: AppEnv, deps: ScheduledDeps = {}) {
  const db = deps.db ?? createDb(env.DB);
  const rows = await db.select({ id: workspaces.id }).from(workspaces);
  const totals = { workspaces: rows.length, probed: 0 };
  for (const row of rows) {
    const scope = scopeFor(row.id);
    try {
      const bank = createDemoBank({ db, scope, now: deps.now });
      const summary = await probeDueTools({
        db,
        scope,
        masterKey: env.SECRETS_MASTER_KEY,
        fetch: createDemoFetch(bank, deps.fetch ?? fetch),
        now: deps.now,
      });
      totals.probed += summary.probed;
    } catch {
      console.error(JSON.stringify({ level: 'error', msg: 'probe_failed', workspace_id: row.id }));
    }
  }
  return totals;
}
