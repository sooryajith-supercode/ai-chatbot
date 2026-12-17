'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, Bot, json } from '@/lib/api';
import { Skeleton } from '@/components/Skeleton';

interface Question { id: string; question: string; status: string; created_at: string; conversation_id: string | null }

export function Unanswered({ bot }: { bot: Bot }) {
  const [status, setStatus] = useState<'open' | 'resolved' | 'ignored'>('open');
  const [items, setItems] = useState<Question[] | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Question[]>(`/bots/${bot.id}/unanswered?status=${status}`).then(setItems).catch((e) => setError(e.message));
  }, [bot.id, status]);
  // Skeleton only when switching lists, not on every refresh after an action.
  useEffect(() => { setItems(null); load(); }, [load]);

  async function setQStatus(id: string, s: string) {
    await api(`/unanswered/${id}`, { method: 'PATCH', body: json({ status: s }) }).catch((e) => setError(e.message));
    load();
  }

  /** Turns an unanswered question into an FAQ, so the bot can answer it next time. */
  async function addFaq(q: Question) {
    if (!answer.trim()) return;
    try {
      await api(`/bots/${bot.id}/knowledge`, { method: 'POST', body: json({ type: 'faq', title: q.question, content: answer }) });
      await api(`/unanswered/${q.id}`, { method: 'PATCH', body: json({ status: 'resolved' }) });
      setAnswering(null);
      setAnswer('');
      load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <div className="card">
      <div className="row between">
        <div>
          <h2 style={{ margin: 0 }}>Questions the chatbot couldn't answer</h2>
          <p className="muted">Answer them here and they're added to your FAQs, so the bot knows next time.</p>
        </div>
        <div className="subnav" style={{ margin: 0 }}>
          {(['open', 'resolved', 'ignored'] as const).map((s) => (
            <button key={s} className={`pill ${status === s ? 'active' : ''}`} onClick={() => setStatus(s)}>{s[0].toUpperCase() + s.slice(1)}</button>
          ))}
        </div>
      </div>
      {error && <div className="alert error">{error}</div>}
      {items === null && !error && <Skeleton />}
      {items?.length === 0 && <p className="muted">Nothing here. 🎉</p>}
      {items?.map((q) => (
        <div key={q.id} className="list-row">
          <div className="row between">
            <strong style={{ flex: 1 }}>{q.question}</strong>
            <span className="muted small">{new Date(q.created_at).toLocaleString()}</span>
          </div>
          {status === 'open' && answering !== q.id && (
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn sm primary" onClick={() => { setAnswering(q.id); setAnswer(''); }}>Add answer as FAQ</button>
              <button className="btn sm" onClick={() => setQStatus(q.id, 'resolved')}>Mark resolved</button>
              <button className="btn sm" onClick={() => setQStatus(q.id, 'ignored')}>Ignore</button>
            </div>
          )}
          {status !== 'open' && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => setQStatus(q.id, 'open')}>Reopen</button>}
          {answering === q.id && (
            <div style={{ marginTop: 8 }}>
              <textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Type the correct answer…" autoFocus />
              <div className="row" style={{ marginTop: 6 }}>
                <button className="btn sm primary" onClick={() => addFaq(q)}>Save FAQ</button>
                <button className="btn sm" onClick={() => setAnswering(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
