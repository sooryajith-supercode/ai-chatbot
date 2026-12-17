'use client';
import { useRef, useState } from 'react';
import { api, Bot, json } from '@/lib/api';
import { Typing } from '@/components/Skeleton';

interface Turn { role: 'user' | 'assistant'; content: string; answered?: boolean; sources?: { title: string; similarity: number }[]; latencyMs?: number }

export function Playground({ bot }: { bot: Bot }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const message = input.trim();
    if (!message || busy) return;
    setInput('');
    setError(null);
    setBusy(true);
    const history = turns.map(({ role, content }) => ({ role, content }));
    setTurns((t) => [...t, { role: 'user', content: message }]);
    try {
      const r = await api<{ reply: string; answered: boolean; sources: Turn['sources']; latencyMs: number }>(
        `/bots/${bot.id}/playground`,
        { method: 'POST', body: json({ message, history }) },
      );
      setTurns((t) => [...t, { role: 'assistant', content: r.reply, answered: r.answered, sources: r.sources, latencyMs: r.latencyMs }]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    }
  }

  return (
    <div className="card">
      <div className="row between">
        <div>
          <h2 style={{ margin: 0 }}>Test your chatbot</h2>
          <p className="muted">Same answers your visitors get, plus which knowledge was used. Test chats aren't saved.</p>
        </div>
        <button className="btn sm" onClick={() => setTurns([])}>Clear</button>
      </div>
      {error && <div className="alert error">{error}</div>}
      <div className="chat" style={{ minHeight: 300 }}>
        {turns.length === 0 && <p className="muted">Ask something your customers would ask.</p>}
        {turns.map((t, i) => (
          <div key={i} className={`bubble ${t.role} ${t.answered === false ? 'unanswered' : ''}`}>
            {t.content}
            {t.role === 'assistant' && (
              <div className="small muted" style={{ marginTop: 6 }}>
                {t.answered === false
                  ? '⚠ Not found in knowledge base — would be logged as unanswered'
                  : t.sources?.length
                    ? `Used: ${t.sources.map((s) => `${s.title} (${Math.round(s.similarity * 100)}%)`).join(', ')}`
                    : 'No knowledge used'}
                {t.latencyMs ? ` · ${(t.latencyMs / 1000).toFixed(1)}s` : ''}
              </div>
            )}
          </div>
        ))}
        {busy && <Typing />}
        <div ref={endRef} />
      </div>
      <form onSubmit={send} className="row" style={{ marginTop: 12 }}>
        <input style={{ flex: 1 }} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a question…" />
        <button className="btn primary" disabled={busy}>Send</button>
      </form>
    </div>
  );
}
