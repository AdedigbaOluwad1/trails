export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ChatRequest {
  messages: Message[];
  tools?: ToolDef[];
  tool_choice?: 'auto' | { name: string };
  max_tokens?: number;
  temperature?: number;
}

export interface ChatResponse {
  content: string | null;
  tool_calls: ToolCall[];
  usage?: { input: number; output: number };
  raw_model?: string;
}

export interface LLMProvider {
  chat(req: ChatRequest): Promise<ChatResponse>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly options: { status?: number; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
  }

  get status() {
    return this.options.status;
  }

  get retryable() {
    return this.options.retryable ?? false;
  }
}

export interface ParseErrorArguments {
  __parse_error: true;
  raw: string;
}

export function isParseError(value: unknown): value is ParseErrorArguments {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).__parse_error === true
  );
}
