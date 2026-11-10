import type { ToolCall } from '../ai/provider';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { parseDecision, submitDecisionTool, type Decision } from './decision';
import { buildSystemPrompt, buildUserMessage, type PromptDispute } from './prompt';
import type { DecisionSpec, ToolRuntime } from './runtime';
import { runTool, toolDefs } from './tools/registry';
import type { ToolContext } from './tools/types';

export const FALLBACK_DECISION: Decision = {
  classified_type: 'unknown',
  outcome: 'escalate',
  confidence: 0,
  risk_level: 'medium',
  fraud_suspected: false,
  recommended_action: 'manual_review',
  reasoning: 'Agent did not reach a decision within limits.',
  evidence: [],
  customer_message:
    'Thank you for your patience. Your dispute needs a closer look from our team and we will update you as soon as we can.',
};

export const legacyDecisionSpec: DecisionSpec<Decision> = {
  tool: submitDecisionTool,
  parse: parseDecision,
  fallback: FALLBACK_DECISION,
  fallbackReason: FALLBACK_DECISION.reasoning,
};

export function legacyToolRuntime(
  context: Omit<ToolContext, 'now'>,
  now: () => number,
): ToolRuntime {
  return {
    defs: toolDefs(),
    async run(call: ToolCall) {
      const started = now();
      const result = await runTool({ ...context, now: now() }, call.name, call.arguments);
      return {
        audit: result,
        latencyMs: Math.max(0, now() - started),
        content: (stepId) => JSON.stringify({ step_id: stepId, ...result }),
      };
    },
  };
}

export interface LegacyAgentInput {
  db: Db;
  scope: Scope;
  dispute: PromptDispute;
  config: { maxSteps: number; duplicateWindowMinutes: number };
  now?: () => number;
}

export function legacyAgentSpec(input: LegacyAgentInput) {
  const { db, scope, dispute, config } = input;
  return {
    caseId: dispute.id,
    systemPrompt: buildSystemPrompt(config),
    userMessage: buildUserMessage(dispute),
    tools: legacyToolRuntime(
      { db, scope, customerId: dispute.customerId, transactionId: dispute.transactionId },
      input.now ?? Date.now,
    ),
    decision: legacyDecisionSpec,
    config: { maxSteps: config.maxSteps },
  };
}
