import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { listAllToolHealth } from '../db/repos/toolHealth';
import { resolveCaseTools } from '../agent/gatewayRuntime';
import { listTools } from '../db/repos/tools';
import { modelInputNames } from '../gateway/inputs';
import { callTool, type GatewayDeps } from '../gateway/run';
import { HttpError } from '../errors';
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

export async function probeOneTool(deps: GatewayDeps & { db: Db; scope: Scope }, toolId: string) {
  const tool = (await listTools(deps.db, deps.scope)).find((t) => t.id === toolId);
  if (!tool) throw new HttpError(404, 'not_found', 'That tool does not exist.');
  const { resolved } = await resolveCaseTools(deps.db, deps.scope, [tool.name]);
  const entry = resolved[0];
  if (!entry) throw new HttpError(404, 'not_found', 'That tool has no published version.');
  if (!entry.definition.health) {
    throw new HttpError(
      409,
      'no_check_values',
      'This tool has no check values. Edit it and fill in the check values first.',
    );
  }
  const probeInput = entry.definition.health.probe_input;
  const names = new Set(modelInputNames(entry.definition));
  const record = await callTool(deps, {
    tool: entry.tool,
    version: entry.version,
    connection: entry.connection,
    modelArguments: Object.fromEntries(
      Object.entries(probeInput).filter(([key]) => names.has(key)),
    ),
    facts: probeInput,
  });
  await recordToolCall(
    { db: deps.db, scope: deps.scope, now: deps.now },
    record,
    entry.definition.limits.timeout_ms,
    'probe',
  );
  return {
    ok: record.ok,
    latency_ms: record.latency_ms,
    drift: record.drift.length > 0,
    error: record.error?.message ?? null,
  };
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
