import { z } from '@hono/zod-openapi';
import type { ToolDef } from '../../ai/provider';
import { isParseError } from '../../ai/provider';
import { findRelatedTransactions } from './findRelatedTransactions';
import { getCustomerHistory } from './getCustomerHistory';
import { getCustomerProfile } from './getCustomerProfile';
import { getDeviceAndLocation } from './getDeviceAndLocation';
import { getLedgerEntries } from './getLedgerEntries';
import { getMerchantInfo } from './getMerchantInfo';
import { getSettlementStatus } from './getSettlementStatus';
import { getTransaction } from './getTransaction';
import { truncateOutput } from './truncate';
import { ToolError, type ToolContext, type ToolDefinition, type ToolResult } from './types';

export const TOOLS: ToolDefinition[] = [
  getTransaction,
  getCustomerProfile,
  getCustomerHistory,
  getLedgerEntries,
  getSettlementStatus,
  getDeviceAndLocation,
  getMerchantInfo,
  findRelatedTransactions,
];

const BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));

export function toolDefs(): ToolDef[] {
  return TOOLS.map((tool) => {
    const parameters = z.toJSONSchema(tool.params, { io: 'input' }) as Record<string, unknown>;
    delete parameters.$schema;
    return { name: tool.name, description: tool.description, parameters };
  });
}

export async function runTool(ctx: ToolContext, name: string, args: unknown): Promise<ToolResult> {
  const tool = BY_NAME.get(name);
  if (!tool) {
    return {
      ok: false,
      error: `Unknown tool "${name.slice(0, 60)}". Available tools: ${TOOLS.map((t) => t.name).join(', ')}.`,
    };
  }
  if (isParseError(args)) {
    return { ok: false, error: 'The arguments were not valid JSON. Send a JSON object.' };
  }

  const parsed = tool.params.safeParse(args ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`)
      .join('; ');
    return { ok: false, error: `Invalid arguments. ${problems}` };
  }

  try {
    const data = await tool.run(ctx, parsed.data);
    return { ok: true, data: truncateOutput(data) };
  } catch (error) {
    if (error instanceof ToolError) return { ok: false, error: error.message };
    return { ok: false, error: 'The tool failed. Try again or continue without it.' };
  }
}
