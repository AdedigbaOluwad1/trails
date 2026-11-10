import type { ToolCall, ToolDef } from '../ai/provider';
import { isParseError } from '../ai/provider';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getConnectionByName, type ConnectionRow } from '../db/repos/connections';
import {
  getToolByName,
  getToolVersionById,
  type ToolRow,
  type ToolVersionRow,
} from '../db/repos/tools';
import { toolDefinitionSchema } from '../schemas/tools';
import { callTool, type GatewayDeps, type ToolCallRecord } from '../gateway/run';
import { modelInputNames, type CaseFacts, type ToolDefinitionData } from '../gateway/inputs';
import type { ToolRunOutcome, ToolRuntime } from './runtime';

export interface ResolvedTool {
  tool: ToolRow;
  version: ToolVersionRow;
  connection: ConnectionRow;
  definition: ToolDefinitionData;
}

const MAX_EXAMPLE_CHARS = 600;

export function toolFunctionDef(definition: ToolDefinitionData): ToolDef {
  const names = modelInputNames(definition);
  const properties: Record<string, unknown> = {};
  for (const name of names) {
    const spec = definition.inputs[name]!;
    properties[name] = {
      type: spec.type,
      ...(spec.description ? { description: spec.description } : {}),
      ...(spec.enum ? { enum: spec.enum } : {}),
      ...(spec.pattern ? { pattern: `^(?:${spec.pattern})$` } : {}),
      ...(spec.type === 'string' ? { maxLength: spec.max_length ?? 200 } : {}),
    };
  }
  const returns = definition.response.fields.map((f) => `- ${f.path}: ${f.meaning}`).join('\n');
  const example = JSON.stringify(definition.response.example).slice(0, MAX_EXAMPLE_CHARS);
  return {
    name: definition.name,
    description: `${definition.description}\nReturns:\n${returns}\nExample response: ${example}`,
    parameters: {
      type: 'object',
      properties,
      required: names,
      additionalProperties: false,
    },
  };
}

export async function resolveCaseTools(
  db: Db,
  scope: Scope,
  names: string[],
): Promise<{ resolved: ResolvedTool[]; missing: string[] }> {
  const resolved: ResolvedTool[] = [];
  const missing: string[] = [];
  for (const name of names) {
    const tool = await getToolByName(db, scope, name);
    const version =
      tool?.currentVersionId && tool.status === 'active'
        ? await getToolVersionById(db, scope, tool.currentVersionId)
        : undefined;
    const parsed = version
      ? toolDefinitionSchema.safeParse(JSON.parse(version.definitionJson))
      : null;
    const connection = parsed?.success
      ? await getConnectionByName(db, scope, parsed.data.connection)
      : undefined;
    if (!tool || !version || !parsed?.success || !connection) {
      missing.push(name);
      continue;
    }
    resolved.push({ tool, version, connection, definition: parsed.data });
  }
  return { resolved, missing };
}

export interface GatewayRuntimeInput {
  gateway: GatewayDeps;
  tools: ResolvedTool[];
  facts: CaseFacts;
  onCall?: (record: ToolCallRecord, timeoutMs: number) => Promise<void>;
}

export function createGatewayRuntime(input: GatewayRuntimeInput): ToolRuntime {
  const byName = new Map(input.tools.map((t) => [t.definition.name, t]));
  const now = input.gateway.now ?? Date.now;

  return {
    defs: input.tools.map((t) => toolFunctionDef(t.definition)),
    async run(call: ToolCall): Promise<ToolRunOutcome> {
      const started = now();
      const target = byName.get(call.name);
      if (!target) {
        const audit = {
          ok: false,
          error: { code: 'tool_unavailable', message: 'This tool is not available.' },
        };
        return {
          audit,
          latencyMs: 0,
          content: (stepId) =>
            JSON.stringify({ step_id: stepId, ok: false, error: 'tool_unavailable' }),
        };
      }
      const args =
        isParseError(call.arguments) ||
        call.arguments === null ||
        typeof call.arguments !== 'object' ||
        Array.isArray(call.arguments)
          ? null
          : (call.arguments as Record<string, unknown>);
      if (!args) {
        return {
          audit: {
            ok: false,
            tool_name: call.name,
            error: { code: 'invalid_input', message: 'Send a JSON object of arguments.' },
          },
          latencyMs: 0,
          content: (stepId) =>
            JSON.stringify({ step_id: stepId, ok: false, error: 'invalid_input' }),
        };
      }
      const record = await callTool(input.gateway, {
        tool: target.tool,
        version: target.version,
        connection: target.connection,
        modelArguments: args,
        facts: input.facts,
      });
      await input.onCall?.(record, target.definition.limits.timeout_ms).catch(() => undefined);
      const { model_text: modelText, ...audit } = record;
      return {
        audit,
        latencyMs: Math.max(0, now() - started),
        content: (stepId) => JSON.stringify({ step_id: stepId, ok: audit.ok, result: modelText }),
      };
    },
  };
}
