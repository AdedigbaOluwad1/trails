import { z } from '@hono/zod-openapi';
import {
  ProviderError,
  type ChatRequest,
  type ChatResponse,
  type LLMProvider,
  type Message,
  type ToolCall,
} from '../provider';

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  gatewayToken?: string;
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_RETRIES = 2;
const DEFAULT_BACKOFF_MS = 500;
const MAX_RETRY_AFTER_MS = 10_000;
const DEFAULT_TEMPERATURE = 0.1;
const MAX_ERROR_CHARS = 200;

const responseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().optional(),
                function: z.object({
                  name: z.string(),
                  arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
                }),
              }),
            )
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() })
    .optional(),
});

const RESERVED_BODY_KEYS = [
  'model',
  'messages',
  'tools',
  'tool_choice',
  'max_tokens',
  'temperature',
  'stream',
];

function safeExtraBody(extra: Record<string, unknown> | undefined) {
  if (!extra) return {};
  return Object.fromEntries(
    Object.entries(extra).filter(([key]) => !RESERVED_BODY_KEYS.includes(key)),
  );
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function parseToolArguments(raw: string | Record<string, unknown> | undefined): unknown {
  if (raw === undefined) return {};
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (trimmed === '') return {};

  const candidates = [trimmed];
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenced?.[1] !== undefined) candidates.push(fenced[1]);

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return { __parse_error: true, raw };
}

function toWireMessage(message: Message) {
  if (message.role === 'assistant') {
    return {
      role: 'assistant',
      content: message.content ?? '',
      ...(message.tool_calls?.length
        ? {
            tool_calls: message.tool_calls.map((call) => ({
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
            })),
          }
        : {}),
    };
  }
  return message;
}

function redact(text: string, secrets: (string | undefined)[]) {
  let out = text;
  for (const secret of secrets) if (secret) out = out.split(secret).join('[redacted]');
  return out.slice(0, MAX_ERROR_CHARS);
}

export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): LLMProvider {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_RETRIES;
  const backoffMs = options.backoffMs ?? DEFAULT_BACKOFF_MS;
  const sleep = options.sleep ?? defaultSleep;
  const url = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const secrets = [options.apiKey, options.gatewayToken];

  function headers() {
    const out: Record<string, string> = { 'content-type': 'application/json' };
    if (options.apiKey) out.authorization = `Bearer ${options.apiKey}`;
    if (options.gatewayToken) out['cf-aig-authorization'] = `Bearer ${options.gatewayToken}`;
    return out;
  }

  function buildBody(req: ChatRequest) {
    const tools = req.tools?.length
      ? req.tools.map((tool) => ({
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          },
        }))
      : undefined;
    const toolChoice =
      tools && req.tool_choice
        ? req.tool_choice === 'auto'
          ? 'auto'
          : { type: 'function', function: { name: req.tool_choice.name } }
        : undefined;
    return JSON.stringify({
      ...safeExtraBody(options.extraBody),
      model: options.model,
      messages: req.messages.map(toWireMessage),
      ...(tools ? { tools } : {}),
      ...(toolChoice ? { tool_choice: toolChoice } : {}),
      ...(req.max_tokens ? { max_tokens: req.max_tokens } : {}),
      temperature: req.temperature ?? DEFAULT_TEMPERATURE,
    });
  }

  async function attempt(body: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await doFetch(url, {
        method: 'POST',
        headers: headers(),
        body,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ProviderError(`Provider request timed out after ${timeoutMs} ms`, {
          retryable: true,
        });
      }
      const reason = error instanceof Error ? error.message : 'unknown error';
      throw new ProviderError(`Provider request failed: ${redact(reason, secrets)}`, {
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function failureFrom(res: Response): Promise<ProviderError> {
    let detail = '';
    try {
      const json = (await res.json()) as {
        error?: { message?: unknown } | string;
        errors?: { message?: unknown }[];
      };
      const message =
        typeof json.error === 'string'
          ? json.error
          : (json.error?.message ?? json.errors?.[0]?.message);
      if (typeof message === 'string') detail = `: ${redact(message, secrets)}`;
    } catch {
      detail = '';
    }
    const retryable = res.status === 429 || res.status >= 500;
    return new ProviderError(`Provider returned ${res.status}${detail}`, {
      status: res.status,
      retryable,
    });
  }

  function retryDelay(attemptIndex: number, res?: Response) {
    const header = res?.headers.get('retry-after');
    const seconds = header === null || header === undefined ? NaN : Number(header);
    if (Number.isFinite(seconds) && seconds >= 0)
      return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
    return backoffMs * 2 ** attemptIndex;
  }

  function toResponse(raw: unknown): ChatResponse {
    const parsed = responseSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError('Provider returned an unexpected response shape');
    const { choices, usage, model } = parsed.data;
    const message = choices[0]!.message;
    const toolCalls: ToolCall[] = (message.tool_calls ?? []).map((call, index) => ({
      id: call.id || `call_${index}`,
      name: call.function.name,
      arguments: parseToolArguments(call.function.arguments),
    }));
    return {
      content: message.content ?? null,
      tool_calls: toolCalls,
      ...(usage
        ? { usage: { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0 } }
        : {}),
      ...(model ? { raw_model: model } : {}),
    };
  }

  return {
    async chat(req) {
      const body = buildBody(req);
      let lastError: ProviderError | undefined;

      for (let attemptIndex = 0; attemptIndex <= maxRetries; attemptIndex++) {
        let res: Response | undefined;
        try {
          res = await attempt(body);
          if (res.ok) {
            let json: unknown;
            try {
              json = await res.json();
            } catch {
              throw new ProviderError('Provider returned a body that is not JSON');
            }
            return toResponse(json);
          }
          lastError = await failureFrom(res);
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          lastError = error;
        }

        if (!lastError.retryable || attemptIndex === maxRetries) throw lastError;
        await sleep(retryDelay(attemptIndex, res));
      }
      throw lastError ?? new ProviderError('Provider request failed');
    },
  };
}
