import { ChatRequest, ChatResult, EMBEDDING_DIMENSIONS, EMBEDDING_MODELS, PROVIDER_TIMEOUT_MS, ProviderError, providerFetchError } from './types.js';

// Current Gemini models think before answering, and thinking tokens count against
// maxOutputTokens. Without headroom a 600-token cap can be used up by thinking,
// leaving an empty reply. Answer length is still steered by the prompt.
const THINKING_HEADROOM_TOKENS = 4096;

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

async function call(path: string, apiKey: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  }).catch((e) => { throw providerFetchError('Gemini', e); });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ProviderError('Gemini', res.status, json?.error?.message ?? res.statusText);
  return json;
}

export async function geminiChat(req: ChatRequest): Promise<ChatResult> {
  const json = await call(`/models/${encodeURIComponent(req.model)}:generateContent`, req.apiKey, {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    generationConfig: { temperature: req.temperature, maxOutputTokens: req.maxTokens + THINKING_HEADROOM_TOKENS },
  });
  const candidate = json.candidates?.[0];
  const parts: { text?: string; thought?: boolean }[] = candidate?.content?.parts ?? [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  if (!text.trim()) {
    const reason = candidate?.finishReason ?? json.promptFeedback?.blockReason ?? 'no candidates';
    throw new ProviderError('Gemini', 502, `empty reply (finish reason: ${reason})`);
  }
  return {
    text,
    promptTokens: json.usageMetadata?.promptTokenCount,
    completionTokens: json.usageMetadata?.candidatesTokenCount,
  };
}

/** Embeddings below 3072 dims from gemini-embedding-001 must be L2-normalised. */
function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

export async function geminiEmbed(
  apiKey: string,
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_DOCUMENT',
): Promise<number[][]> {
  const model = EMBEDDING_MODELS.gemini;
  const json = await call(`/models/${model}:batchEmbedContents`, apiKey, {
    requests: texts.map((text) => ({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: EMBEDDING_DIMENSIONS,
    })),
  });
  return (json.embeddings as { values: number[] }[]).map((e) => normalize(e.values));
}
