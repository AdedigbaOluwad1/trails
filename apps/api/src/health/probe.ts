import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { listAllToolHealth } from '../db/repos/toolHealth';
import { resolveCaseTools } from '../agent/gatewayRuntime';
import { listTools } from '../db/repos/tools';
import { modelInputNames } from '../gateway/inputs';
import { callTool, type GatewayDeps } from '../gateway/run';
import { recordToolCall } from './record';

export interface ProbeDeps extends GatewayDeps {
  maxProbes?: number;
}

export interface ProbeSummary {
  probed: number;
  skipped: number;
}

export async function probeDueTools(deps: ProbeDeps): Promise<ProbeSummary> {
  const now = (deps.now ?? Date.now)();
  const tools = await listTools(deps.db, deps.scope);
  const health = new Map(
    (await listAllToolHealth(deps.db, deps.scope)).map((row) => [row.toolId, row]),
  );
  const { resolved } = await resolveCaseTools(
    deps.db,
    deps.scope,
    tools.map((t) => t.name),
  );

  const due = resolved
    .filter((entry) => entry.definition.health)
    .filter((entry) => {
      const last = health.get(entry.tool.id)?.lastCheckedAt ?? 0;
      const interval = (entry.definition.health?.interval_seconds ?? 300) * 1000;
      return now - last >= interval;
    })
    .slice(0, deps.maxProbes ?? 20);

  for (const entry of due) {
    const probeInput = entry.definition.health?.probe_input ?? {};
    const names = new Set(modelInputNames(entry.definition));
    const modelArguments = Object.fromEntries(
      Object.entries(probeInput).filter(([key]) => names.has(key)),
    );
    const record = await callTool(deps, {
      tool: entry.tool,
      version: entry.version,
      connection: entry.connection,
      modelArguments,
      facts: probeInput,
    });
    await recordToolCall(
      { db: deps.db, scope: deps.scope, now: deps.now },
      record,
      entry.definition.limits.timeout_ms,
      'probe',
    );
  }
  return { probed: due.length, skipped: resolved.length - due.length };
}

export async function toolHealthStates(db: Db, scope: Scope, toolNames: string[]) {
  const tools = await listTools(db, scope);
  const wanted = tools.filter((t) => toolNames.includes(t.name));
  const rows = await listAllToolHealth(db, scope);
  const byId = new Map(rows.map((row) => [row.toolId, row.state]));
  return wanted.map((tool) => ({
    name: tool.name,
    health: (byId.get(tool.id) ?? 'unknown') as 'unknown' | 'green' | 'amber' | 'red',
  }));
}
