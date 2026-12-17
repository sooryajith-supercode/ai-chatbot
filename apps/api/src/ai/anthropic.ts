import { ChatMessage, ChatRequest, ChatResult, PROVIDER_TIMEOUT_MS, ProviderError, providerFetchError } from './types.js';

/** Anthropic requires the first message to be from the user and roles to alternate. */
function normalizeTurns(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content;
    else out.push({ ...m });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

export async function anthropicChat(req: ChatRequest): Promise<ChatResult> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': req.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: req.model,
      system: req.system,
      max_tokens: req.maxTokens,
      temperature: req.temperature,
      messages: normalizeTurns(req.messages),
    }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  }).catch((e) => { throw providerFetchError('Anthropic', e); });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ProviderError('Anthropic', res.status, json?.error?.message ?? res.statusText);
  const text = (json.content as { type: string; text?: string }[] | undefined)
    ?.filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('') ?? '';
  return { text, promptTokens: json.usage?.input_tokens, completionTokens: json.usage?.output_tokens };
}
