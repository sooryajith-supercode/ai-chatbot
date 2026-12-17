import { ChatRequest, ChatResult, EMBEDDING_DIMENSIONS, EMBEDDING_MODELS, PROVIDER_TIMEOUT_MS, ProviderError, providerFetchError } from './types.js';

const BASE = 'https://api.openai.com/v1';

async function call(path: string, apiKey: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  }).catch((e) => { throw providerFetchError('OpenAI', e); });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ProviderError('OpenAI', res.status, json?.error?.message ?? res.statusText);
  return json;
}

export async function openaiChat(req: ChatRequest): Promise<ChatResult> {
  const json = await call('/chat/completions', req.apiKey, {
    model: req.model,
    temperature: req.temperature,
    max_tokens: req.maxTokens,
    messages: [{ role: 'system', content: req.system }, ...req.messages],
  });
  return {
    text: json.choices?.[0]?.message?.content ?? '',
    promptTokens: json.usage?.prompt_tokens,
    completionTokens: json.usage?.completion_tokens,
  };
}

export async function openaiEmbed(apiKey: string, texts: string[]): Promise<number[][]> {
  const json = await call('/embeddings', apiKey, {
    model: EMBEDDING_MODELS.openai,
    input: texts,
    dimensions: EMBEDDING_DIMENSIONS,
  });
  return (json.data as { index: number; embedding: number[] }[])
    .sort((a, b) => a.index - b.index)
    .map((d) => d.embedding);
}
