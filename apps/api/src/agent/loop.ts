import { ID_PREFIXES } from '@trails/shared';
import {
  ProviderError,
  isParseError,
  type ChatResponse,
  type LLMProvider,
  type Message,
  type ToolCall,
} from '../ai/provider';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { newId } from '../db/ids';
import { insertInvestigation, nextAttempt, updateInvestigation } from '../db/repos/investigations';
import { appendStep, type AppendStepInput } from './audit';
import { SUBMIT_DECISION, parseDecision, submitDecisionTool, type Decision } from './decision';
import { buildSystemPrompt, buildUserMessage, type PromptDispute } from './prompt';
import { runTool, toolDefs } from './tools/registry';
import type { ToolContext, ToolResult } from './tools/types';

export const MAX_TOKENS_PER_TURN = 1500;
const NUDGE_MESSAGE = 'Call submit_decision with your decision.';
const FINAL_MESSAGE =
  'You have no more turns for lookups. Call submit_decision now. Base your confidence on how strong the evidence you already gathered is; do not lower it because the turns ran out. Send each field with its proper type: evidence as an array and fraud_suspected as a boolean.';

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

export interface AgentConfig {
  maxSteps: number;
  duplicateWindowMinutes: number;
}

export interface AgentRunInput {
  db: Db;
  scope: Scope;
  provider: LLMProvider;
  dispute: PromptDispute;
  config: AgentConfig;
  profile: { name: string; model: string };
  now?: () => number;
}

export interface AgentRunResult {
  investigationId: string;
  attempt: number;
  decision: Decision;
  source: 'model' | 'fallback';
  turns: number;
  stepsCount: number;
  tokensIn: number;
  tokensOut: number;
}

interface TimedResult {
  result: ToolResult;
  latencyMs: number;
}

export async function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  const { db, scope, provider, dispute, config, profile } = input;
  const now = input.now ?? Date.now;

  const attempt = await nextAttempt(db, scope, dispute.id);
  const investigationId = newId(ID_PREFIXES.investigation, now());
  await insertInvestigation(db, scope, {
    id: investigationId,
    disputeId: dispute.id,
    attempt,
    status: 'running',
    profile: profile.name,
    model: profile.model,
    startedAt: now(),
  });

  let stepsCount = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let turns = 0;
  let toolOrdinal = 0;

  const record = async (step: Omit<AppendStepInput, 'investigationId' | 'now'>) => {
    const row = await appendStep(db, scope, { ...step, investigationId, now: now() });
    stepsCount = row.seq;
    return row;
  };
  const syncProgress = () =>
    updateInvestigation(db, scope, investigationId, { stepsCount, tokensIn, tokensOut });

  const toolContext: ToolContext = {
    db,
    scope,
    now: now(),
    customerId: dispute.customerId,
    transactionId: dispute.transactionId,
  };

  const timedTool = async (call: ToolCall): Promise<TimedResult> => {
    const started = now();
    const result = await runTool({ ...toolContext, now: now() }, call.name, call.arguments);
    return { result, latencyMs: Math.max(0, now() - started) };
  };

  const chat = async (messages: Message[], options: { forced: boolean }): Promise<ChatResponse> => {
    const started = now();
    const response = await provider.chat({
      messages,
      tools: options.forced ? [submitDecisionTool] : [...toolDefs(), submitDecisionTool],
      tool_choice: options.forced ? { name: SUBMIT_DECISION } : 'auto',
      max_tokens: MAX_TOKENS_PER_TURN,
    });
    tokensIn += response.usage?.input ?? 0;
    tokensOut += response.usage?.output ?? 0;
    await record({
      kind: 'model',
      input: { turn: turns + 1, forced: options.forced, messages: messages.length },
      output: {
        content: response.content,
        tool_calls: response.tool_calls.map(({ id, name, arguments: args }) => ({
          id,
          name,
          arguments: args,
        })),
        usage: response.usage ?? null,
      },
      latencyMs: now() - started,
    });
    return response;
  };

  try {
    await record({
      kind: 'system',
      input: { dispute_id: dispute.id, attempt, profile: profile.name, model: profile.model },
      output: { message: 'Investigation started' },
    });

    const messages: Message[] = [
      { role: 'system', content: buildSystemPrompt(config) },
      { role: 'user', content: buildUserMessage(dispute) },
    ];

    let nudges = 0;
    let decisionRetries = 0;
    let decision: Decision | null = null;
    let exhausted = false;

    while (turns < config.maxSteps && !exhausted) {
      const response = await chat(messages, { forced: false });
      turns += 1;
      messages.push({
        role: 'assistant',
        content: response.content,
        ...(response.tool_calls.length ? { tool_calls: response.tool_calls } : {}),
      });

      if (response.tool_calls.length === 0) {
        if (nudges < 1) {
          nudges += 1;
          messages.push({ role: 'user', content: NUDGE_MESSAGE });
          await syncProgress();
          continue;
        }
        break;
      }

      const executed = new Map<string, Promise<TimedResult>>();
      for (const call of response.tool_calls) {
        if (call.name !== SUBMIT_DECISION) executed.set(call.id, timedTool(call));
      }

      for (const call of response.tool_calls) {
        if (call.name === SUBMIT_DECISION) {
          const parsed = parseDecision(call.arguments);
          if (parsed.ok) {
            decision = parsed.data;
            break;
          }
          await record({
            kind: 'system',
            input: { event: 'decision_rejected', tool_call_id: call.id },
            output: { error: parsed.error },
          });
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify({ ok: false, error: parsed.error }),
          });
          if (decisionRetries < 1) decisionRetries += 1;
          else exhausted = true;
          continue;
        }

        const { result, latencyMs } = await (executed.get(call.id) as Promise<TimedResult>);
        await record({
          kind: 'tool',
          toolName: call.name,
          input: isParseError(call.arguments)
            ? { __parse_error: true, raw: call.arguments.raw.slice(0, 500) }
            : call.arguments,
          output: result,
          latencyMs,
        });
        toolOrdinal += 1;
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify({ step_id: `S${toolOrdinal}`, ...result }),
        });
      }

      await syncProgress();
      if (decision) break;
    }

    let source: AgentRunResult['source'] = 'model';
    if (!decision) {
      messages.push({ role: 'user', content: FINAL_MESSAGE });
      const forced = await chat(messages, { forced: true });
      const submit = forced.tool_calls.find((call) => call.name === SUBMIT_DECISION);
      const parsed = submit ? parseDecision(submit.arguments) : null;
      if (parsed?.ok) {
        decision = parsed.data;
      } else {
        decision = FALLBACK_DECISION;
        source = 'fallback';
        await record({
          kind: 'system',
          input: { event: 'fallback_decision' },
          output: { message: FALLBACK_DECISION.reasoning },
        });
      }
    }

    await syncProgress();
    return {
      investigationId,
      attempt,
      decision,
      source,
      turns,
      stepsCount,
      tokensIn,
      tokensOut,
    };
  } catch (error) {
    await updateInvestigation(db, scope, investigationId, {
      status: 'failed',
      error: error instanceof ProviderError ? error.message : 'Investigation failed',
      finishedAt: now(),
      stepsCount,
      tokensIn,
      tokensOut,
    }).catch(() => undefined);
    throw error;
  }
}
