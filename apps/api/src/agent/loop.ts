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
import {
  insertInvestigation,
  nextAttempt,
  nextCaseAttempt,
  updateInvestigation,
} from '../db/repos/investigations';
import { appendStep, type StepFacts } from '../ledger/writer';
import type { DecisionSpec, ToolRuntime, ToolRunOutcome } from './runtime';
import { deploymentMode } from '../security/egress';

export const MAX_TOKENS_PER_TURN = 1500;
const NUDGE_MESSAGE = 'Call submit_decision with your decision.';
const FINAL_MESSAGE =
  'You have no more turns for lookups. Call submit_decision now. Base your confidence on how strong the evidence you already gathered is; do not lower it because the turns ran out. Send each field with its proper type: evidence as an array and fraud_suspected as a boolean.';

export interface AgentConfig {
  maxSteps: number;
}

export interface AgentRunInput<D> {
  db: Db;
  scope: Scope;
  provider: LLMProvider;
  caseId: string;
  subject?: 'dispute' | 'case';
  systemPrompt: string;
  userMessage: string;
  tools: ToolRuntime;
  decision: DecisionSpec<D>;
  config: AgentConfig;
  profile: { name: string; model: string };
  caseTypeVersionId?: string;
  pinnedToolVersions?: Record<string, string>;
  now?: () => number;
}

export interface AgentRunResult<D> {
  investigationId: string;
  attempt: number;
  decision: D;
  source: 'model' | 'fallback';
  turns: number;
  stepsCount: number;
  tokensIn: number;
  tokensOut: number;
}

function toolVersionOf(audit: unknown): string | null {
  if (audit === null || typeof audit !== 'object') return null;
  const versionId = (audit as { tool_version_id?: unknown }).tool_version_id;
  return typeof versionId === 'string' ? versionId : null;
}

export async function runAgent<D>(input: AgentRunInput<D>): Promise<AgentRunResult<D>> {
  const { db, scope, provider, caseId, config, profile, tools, decision: spec } = input;
  const now = input.now ?? Date.now;

  const subject = input.subject ?? 'dispute';
  const attempt =
    subject === 'case'
      ? await nextCaseAttempt(db, scope, caseId)
      : await nextAttempt(db, scope, caseId);
  const investigationId = newId(ID_PREFIXES.investigation, now());
  await insertInvestigation(db, scope, {
    id: investigationId,
    ...(subject === 'case' ? { caseId } : { disputeId: caseId }),
    attempt,
    status: 'running',
    profile: profile.name,
    model: profile.model,
    caseTypeVersionId: input.caseTypeVersionId ?? null,
    pinnedToolVersionsJson: input.pinnedToolVersions
      ? JSON.stringify(input.pinnedToolVersions)
      : null,
    startedAt: now(),
  });

  let stepsCount = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let turns = 0;
  let toolOrdinal = 0;

  const record = async (step: Omit<StepFacts, 'investigationId' | 'caseId'>) => {
    const row = await appendStep(
      db,
      scope,
      { ...step, investigationId, caseId: subject === 'case' ? caseId : null },
      { now },
    );
    stepsCount += 1;
    return row;
  };
  const syncProgress = () =>
    updateInvestigation(db, scope, investigationId, { stepsCount, tokensIn, tokensOut });

  const timedTool = async (call: ToolCall): Promise<ToolRunOutcome> => tools.run(call);

  const chat = async (messages: Message[], options: { forced: boolean }): Promise<ChatResponse> => {
    const started = now();
    const response = await provider.chat({
      messages,
      tools: options.forced ? [spec.tool] : [...tools.defs, spec.tool],
      tool_choice: options.forced ? { name: spec.tool.name } : 'auto',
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
      input: {
        ...(subject === 'case' ? { case_id: caseId } : { dispute_id: caseId }),
        attempt,
        profile: profile.name,
        model: profile.model,
        deployment_mode: deploymentMode(),
      },
      output: { message: 'Investigation started' },
    });

    const messages: Message[] = [
      { role: 'system', content: input.systemPrompt },
      { role: 'user', content: input.userMessage },
    ];

    let nudges = 0;
    let decisionRetries = 0;
    let decision: D | null = null;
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

      const executed = new Map<string, Promise<ToolRunOutcome>>();
      for (const call of response.tool_calls) {
        if (call.name !== spec.tool.name) executed.set(call.id, timedTool(call));
      }

      for (const call of response.tool_calls) {
        if (call.name === spec.tool.name) {
          const parsed = spec.parse(call.arguments);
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

        const outcome = await (executed.get(call.id) as Promise<ToolRunOutcome>);
        await record({
          kind: 'tool',
          toolName: call.name,
          input: isParseError(call.arguments)
            ? { __parse_error: true, raw: call.arguments.raw.slice(0, 500) }
            : call.arguments,
          toolVersionId: toolVersionOf(outcome.audit),
          output: outcome.audit,
          latencyMs: outcome.latencyMs,
        });
        toolOrdinal += 1;
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: outcome.content(`S${toolOrdinal}`),
        });
      }

      await syncProgress();
      if (decision) break;
    }

    let source: AgentRunResult<D>['source'] = 'model';
    if (!decision) {
      messages.push({ role: 'user', content: FINAL_MESSAGE });
      const forced = await chat(messages, { forced: true });
      const submit = forced.tool_calls.find((call) => call.name === spec.tool.name);
      const parsed = submit ? spec.parse(submit.arguments) : null;
      if (parsed?.ok) {
        decision = parsed.data;
      } else {
        decision = spec.fallback;
        source = 'fallback';
        await record({
          kind: 'system',
          input: { event: 'fallback_decision' },
          output: { message: spec.fallbackReason },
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
