import type { ChatRequest, ChatResponse, LLMProvider } from '../ai/provider';

export type ScriptEntry = ChatResponse | Error | ((request: ChatRequest) => ChatResponse);

export function createScriptedProvider(script: ScriptEntry[]) {
  const queue = [...script];
  const requests: ChatRequest[] = [];
  const provider: LLMProvider = {
    async chat(request) {
      requests.push(structuredClone(request));
      const next = queue.shift();
      if (!next) throw new Error('Scripted provider ran out of responses');
      if (next instanceof Error) throw next;
      return typeof next === 'function' ? next(request) : next;
    },
  };
  return { provider, requests, remaining: () => queue.length };
}

export function toolTurn(
  calls: { id?: string; name: string; arguments?: unknown }[],
  usage = { input: 100, output: 20 },
): ChatResponse {
  return {
    content: null,
    tool_calls: calls.map((call, index) => ({
      id: call.id ?? `call_${index + 1}`,
      name: call.name,
      arguments: call.arguments ?? {},
    })),
    usage,
  };
}

export function textTurn(content: string, usage = { input: 80, output: 10 }): ChatResponse {
  return { content, tool_calls: [], usage };
}

export function stepIdsFrom(request: ChatRequest): string[] {
  return request.messages.flatMap((message) => {
    if (message.role !== 'tool') return [];
    const parsed = JSON.parse(message.content) as { step_id?: string };
    return parsed.step_id ? [parsed.step_id] : [];
  });
}
