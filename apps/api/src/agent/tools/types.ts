import type { z } from '@hono/zod-openapi';
import type { Db } from '../../db/client';
import type { Scope } from '../../db/scope';

export interface ToolContext {
  db: Db;
  scope: Scope;
  now: number;
  customerId: string;
  transactionId: string;
}

export type ToolData = Record<string, unknown>;

export type ToolResult = { ok: true; data: ToolData } | { ok: false; error: string };

export interface ToolDefinition<P extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  params: P;
  run(ctx: ToolContext, params: z.infer<P>): Promise<ToolData>;
}

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}

export function defineTool<P extends z.ZodType>(tool: ToolDefinition<P>): ToolDefinition {
  return tool as unknown as ToolDefinition;
}
