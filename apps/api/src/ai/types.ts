export type ChatProvider = 'openai' | 'gemini' | 'anthropic';
export type EmbeddingProvider = 'openai' | 'gemini';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  apiKey: string;
  model: string;
  system: string;
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
}

export interface ChatResult {
  text: string;
  promptTokens?: number;
  completionTokens?: number;
}

export const EMBEDDING_DIMENSIONS = 1536;

export const DEFAULT_CHAT_MODELS: Record<ChatProvider, string> = {
  openai: 'gpt-4o-mini',
  gemini: 'gemini-3.5-flash-lite',
  anthropic: 'claude-haiku-5-5',
};

export const EMBEDDING_MODELS: Record<EmbeddingProvider, string> = {
  openai: 'text-embedding-3-small',
  gemini: 'gemini-embedding-001',
};

/** Upper bound for one AI provider call; a hung request must not hang the visitor's chat. */
export const PROVIDER_TIMEOUT_MS = 60_000;

/** Turns a fetch abort/network failure into a ProviderError the callers already handle. */
export function providerFetchError(provider: string, err: unknown): ProviderError {
  const e = err as Error;
  return e?.name === 'TimeoutError'
    ? new ProviderError(provider, 504, `no response within ${PROVIDER_TIMEOUT_MS / 1000}s`)
    : new ProviderError(provider, 503, `request failed: ${e?.message ?? err}`);
}

export class ProviderError extends Error {
  constructor(public provider: string, public status: number, message: string) {
    super(`${provider} error (${status}): ${message}`);
  }
}
