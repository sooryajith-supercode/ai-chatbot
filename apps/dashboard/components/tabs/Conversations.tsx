'use client';
import { useEffect, useState } from 'react';
import { api, Bot } from '@/lib/api';
import { ChatSkeleton, Skeleton } from '@/components/Skeleton';

interface Conversation { id: string; visitor_id: string; page_url: string | null; message_count: number; started_at: string; last_message_at: string }
interface Message { id: number; role: 'user' | 'assistant'; content: string; answered: boolean | null; sources: { title: string }[] | null; created_at: string; latency_ms: number | null }

const PAGE = 30;

function pathOf(url: string | null) {
  if (!url) return '—';
  try { return new URL(url).pathname; } catch { return url; }
}

export function Conversations({ bot }: { bot: Bot }) {
  const [items, setItems] = useState<Conversation[] | null>(null);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(null);
    api<{ items: Conversation[]; total: number }>(`/bots/${bot.id}/conversations?limit=${PAGE}&offset=${offset}`)
      .then((r) => { setItems(r.items); setTotal(r.total); })
      .catch((e) => setError(e.message));
  }, [bot.id, offset]);

  useEffect(() => {
    if (!selected) return;
    setMessages(null);
    api<{ messages: Message[] }>(`/conversations/${selected}/messages`).then((r) => setMessages(r.messages)).catch((e) => setError(e.message));
  }, [selected]);

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="card">
        <h2>{items === null ? 'Conversations' : `${total} conversation${total === 1 ? '' : 's'}`}</h2>
        {error && <div className="alert error">{error}</div>}
        {items === null && !error && <Skeleton rows={5} />}
        {items?.length === 0 && <p className="muted">No conversations yet.</p>}
        {items && items.length > 0 && <table>
          <thead><tr><th>Last message</th><th>Page</th><th>Msgs</th></tr></thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="clickable" onClick={() => setSelected(c.id)} style={selected === c.id ? { background: 'var(--primary-soft)' } : undefined}>
                <td className="small">{new Date(c.last_message_at).toLocaleString()}</td>
                <td className="small muted" style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pathOf(c.page_url)}</td>
                <td>{c.message_count}</td>
              </tr>
            ))}
          </tbody>
        </table>}
        <div className="row between" style={{ marginTop: 10 }}>
          <button className="btn sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>← Newer</button>
          <button className="btn sm" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>Older →</button>
        </div>
      </div>

      <div className="card">
        <h2>Transcript</h2>
        {!selected && <p className="muted">Select a conversation.</p>}
        {selected && messages === null && !error && <ChatSkeleton />}
        {selected && messages && (
          <div className="chat">
            {messages.map((m) => (
              <div key={m.id} className={`bubble ${m.role} ${m.role === 'assistant' && m.answered === false ? 'unanswered' : ''}`}>
                {m.content}
                {m.role === 'assistant' && (
                  <div className="small muted" style={{ marginTop: 4 }}>
                    {m.answered === false ? '⚠ Not answered from knowledge' : m.sources?.length ? `Sources: ${m.sources.map((s) => s.title).join(', ')}` : ''}
                    {m.latency_ms ? ` · ${(m.latency_ms / 1000).toFixed(1)}s` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
