'use client';
import { useState } from 'react';
import { api, Bot, json, Provider } from '@/lib/api';

const MODEL_SUGGESTIONS: Record<Provider, string[]> = {
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
};

export function AiSettings({ bot, onSaved }: { bot: Bot; onSaved: (b: Bot) => void }) {
  const [provider, setProvider] = useState<Provider>(bot.chat_provider);
  const [model, setModel] = useState(bot.chat_model ?? '');
  const [chatKey, setChatKey] = useState('');
  const [embProvider, setEmbProvider] = useState(bot.embedding_provider);
  const [embKey, setEmbKey] = useState('');
  const [systemPrompt, setSystemPrompt] = useState(bot.system_prompt ?? '');
  const [fallback, setFallback] = useState(bot.fallback_message);
  const [temperature, setTemperature] = useState(bot.temperature);
  const [minSim, setMinSim] = useState(bot.min_similarity);
  const [maxTokens, setMaxTokens] = useState(bot.max_answer_tokens);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const needsSeparateEmbeddingKey = provider !== embProvider;

  function changeProvider(p: Provider) {
    setProvider(p);
    setModel('');
    if (p !== 'anthropic') setEmbProvider(p);
    else if (embProvider !== 'openai' && embProvider !== 'gemini') setEmbProvider('openai');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const body: Record<string, unknown> = {
        chat_provider: provider,
        chat_model: model || null,
        embedding_provider: embProvider,
        system_prompt: systemPrompt || null,
        fallback_message: fallback,
        temperature: Number(temperature),
        min_similarity: Number(minSim),
        max_answer_tokens: Number(maxTokens),
      };
      if (chatKey) body.chat_api_key = chatKey;
      if (embKey) body.embedding_api_key = embKey;
      if (provider !== bot.chat_provider && !chatKey) body.chat_api_key = null; // old key belongs to another provider
      const updated = await api<Bot & { reindex_required: boolean }>(`/bots/${bot.id}`, { method: 'PATCH', body: json(body) });
      onSaved(updated);
      setChatKey('');
      setEmbKey('');
      if (updated.reindex_required) {
        await api(`/bots/${bot.id}/reindex`, { method: 'POST' });
        setMsg({ type: 'info', text: 'Saved. Embedding provider changed, so the knowledge base is being re-indexed.' });
      } else {
        setMsg({ type: 'success', text: 'Settings saved.' });
      }
    } catch (e: any) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="card">
        <h2>AI provider</h2>
        {msg && <div className={`alert ${msg.type}`}>{msg.text}</div>}
        <div className="field">
          <label>Provider</label>
          <select value={provider} onChange={(e) => changeProvider(e.target.value as Provider)}>
            <option value="openai">OpenAI</option>
            <option value="gemini">Google Gemini</option>
            <option value="anthropic">Anthropic Claude</option>
          </select>
        </div>
        <div className="field">
          <label>Model</label>
          <input list="models" value={model} onChange={(e) => setModel(e.target.value)} placeholder={`Default: ${MODEL_SUGGESTIONS[provider][0]}`} />
          <datalist id="models">{MODEL_SUGGESTIONS[provider].map((m) => <option key={m} value={m} />)}</datalist>
        </div>
        <div className="field">
          <label>API key</label>
          <input type="password" autoComplete="off" value={chatKey} onChange={(e) => setChatKey(e.target.value)}
            placeholder={bot.chat_key_hint && provider === bot.chat_provider ? `Saved (${bot.chat_key_hint}) — leave blank to keep` : 'Paste your API key'} />
          <div className="hint">Stored encrypted (AES-256). Usage is billed to your own AI account.</div>
        </div>

        <h3 style={{ marginTop: 20 }}>Embeddings (knowledge search)</h3>
        <div className="field">
          <label>Embedding provider</label>
          <select value={embProvider} onChange={(e) => setEmbProvider(e.target.value as 'openai' | 'gemini')}>
            <option value="openai">OpenAI (text-embedding-3-small)</option>
            <option value="gemini">Gemini (gemini-embedding-001)</option>
          </select>
          {provider === 'anthropic' && <div className="hint">Anthropic has no embeddings API, so an OpenAI or Gemini key is needed for search.</div>}
        </div>
        {needsSeparateEmbeddingKey && (
          <div className="field">
            <label>{embProvider === 'openai' ? 'OpenAI' : 'Gemini'} API key for embeddings</label>
            <input type="password" autoComplete="off" value={embKey} onChange={(e) => setEmbKey(e.target.value)}
              placeholder={bot.embedding_key_hint ? `Saved (${bot.embedding_key_hint}) — leave blank to keep` : 'Paste key'} />
          </div>
        )}
        <div className="hint">Changing the embedding provider re-indexes all knowledge automatically.</div>
      </div>

      <div className="card">
        <h2>Behaviour</h2>
        <div className="field">
          <label>Extra instructions</label>
          <textarea rows={6} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="e.g. Always be warm and professional. Recommend booking a demo for enterprise questions. Our support email is help@acme.com." />
          <div className="hint">The assistant always answers only from your knowledge base; these instructions shape tone and focus.</div>
        </div>
        <div className="field">
          <label>Message when the answer isn't known</label>
          <textarea rows={3} value={fallback} onChange={(e) => setFallback(e.target.value)} />
        </div>
        <div className="grid grid-2" style={{ gap: 10 }}>
          <div className="field">
            <label>Creativity ({Number(temperature).toFixed(1)})</label>
            <input type="range" min={0} max={1} step={0.1} value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} />
            <div className="hint">Keep low for factual answers.</div>
          </div>
          <div className="field">
            <label>Max answer length (tokens)</label>
            <input type="number" min={50} max={4000} value={maxTokens} onChange={(e) => setMaxTokens(Number(e.target.value))} />
          </div>
        </div>
        <div className="field">
          <label>Match strictness ({Number(minSim).toFixed(2)})</label>
          <input type="range" min={0} max={0.8} step={0.05} value={minSim} onChange={(e) => setMinSim(Number(e.target.value))} />
          <div className="hint">Minimum similarity for a knowledge snippet to be used. Raise it if answers pull in irrelevant info; lower it if the bot misses things it should know.</div>
        </div>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
      </div>
    </form>
  );
}
