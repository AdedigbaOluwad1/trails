import type { ToolCall, ToolDef } from '../ai/provider';

export interface ToolRunOutcome {
  audit: unknown;
  latencyMs: number;
  content(stepId: string): string;
}

export interface ToolRuntime {
  defs: ToolDef[];
  run(call: ToolCall): Promise<ToolRunOutcome>;
}

export type ParsedDecision<D> = { ok: true; data: D } | { ok: false; error: string };

export interface DecisionSpec<D> {
  tool: ToolDef;
  parse(args: unknown): ParsedDecision<D>;
  fallback: D;
  fallbackReason: string;
}
