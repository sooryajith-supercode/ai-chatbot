import { env } from '../env.js';
import { decrypt } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { anthropicChat } from './anthropic.js';
import { geminiChat, geminiEmbed } from './gemini.js';
import { openaiChat, openaiEmbed } from './openai.js';
import {
  ChatProvider,
  ChatRequest,
  ChatResult,
  DEFAULT_CHAT_MODELS,
  EMBEDDING_MODELS,
  EmbeddingProvider,
  ProviderError,
} from './types.js';

export * from './types.js';

export interface BotAiConfig {
  chat_provider: ChatProvider;
  chat_model: string | null;
  chat_api_key_enc: string | null;
  embedding_provider: EmbeddingProvider;
  embedding_api_key_enc: string | null;
}

export function chat(provider: ChatProvider, req: ChatRequest): Promise<ChatResult> {
  switch (provider) {
    case 'openai': return openaiChat(req);
    case 'gemini': return geminiChat(req);
    case 'anthropic': return anthropicChat(req);
  }
}

// Gemini counts every text in a batch against the per-minute quota (100/min on the free
// tier), so keep its batches well under that.
const BATCH: Record<EmbeddingProvider, number> = { openai: 64, gemini: 50 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * How long to wait before retrying a rate-limited call, or null if retrying won't help
 * (daily quota used up, or a non-retryable error).
 */
export function retryDelayMs(err: unknown, attempt: number): number | null {
  if (!(err instanceof ProviderError) || ![429, 500, 503].includes(err.status)) return null;
  if (err.status === 429 && /per day|daily|PerDay/i.test(err.message)) return null;
  const hinted = err.message.match(/retry in ([\d.]+)\s*s/i);
  const base = hinted ? Number(hinted[1]) * 1000 + 1000 : Math.min(2 ** attempt * 2000, 60_000);
  return base + Math.random() * 1000;
}

async function withRetry<T>(fn: () => Promise<T>, maxWaitMs: number): Promise<T> {
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const delay = retryDelayMs(err, attempt);
      if (delay === null || waited + delay > maxWaitMs) throw err;
      console.warn(`[ai] ${(err as Error).message.slice(0, 120)} … retrying in ${Math.round(delay / 1000)}s`);
      await sleep(delay);
      waited += delay;
    }
  }
}

export async function embed(
  provider: EmbeddingProvider,
  apiKey: string,
  texts: string[],
  mode: 'document' | 'query' = 'document',
): Promise<number[][]> {
  // Indexing runs in the background and can wait out rate limits; a visitor's question can't.
  // On Vercel a function runs for at most maxDuration (300 s), so keep waits well inside it.
  const maxWaitMs = mode === 'query' ? 8_000 : process.env.VERCEL ? 150_000 : 15 * 60_000;
  const size = BATCH[provider];
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += size) {
    const batch = texts.slice(i, i + size);
    const vectors = await withRetry(
      () =>
        provider === 'openai'
          ? openaiEmbed(apiKey, batch)
          : geminiEmbed(apiKey, batch, mode === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT'),
      maxWaitMs,
    );
    out.push(...vectors);
  }
  return out;
}

export function resolveChat(bot: BotAiConfig) {
  if (!bot.chat_api_key_enc) throw new HttpError(400, 'No AI API key configured for this chatbot.');
  return {
    provider: bot.chat_provider,
    model: bot.chat_model || DEFAULT_CHAT_MODELS[bot.chat_provider],
    apiKey: decrypt(bot.chat_api_key_enc, env.ENCRYPTION_KEY),
  };
}

/**
 * Embedding key: explicit embedding key if set, otherwise the chat key when
 * chat and embedding providers are the same (Anthropic has no embeddings API,
 * so Anthropic bots must set an OpenAI or Gemini embedding key).
 */
export function resolveEmbedding(bot: BotAiConfig) {
  const provider = bot.embedding_provider;
  let enc = bot.embedding_api_key_enc;
  if (!enc && bot.chat_provider === provider) enc = bot.chat_api_key_enc;
  if (!enc) {
    throw new HttpError(
      400,
      `No ${provider} API key for embeddings. Add an embedding key in AI settings` +
        (bot.chat_provider === 'anthropic' ? ' (Anthropic does not provide embeddings).' : '.'),
    );
  }
  return { provider, model: EMBEDDING_MODELS[provider], apiKey: decrypt(enc, env.ENCRYPTION_KEY) };
}
