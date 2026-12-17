'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, Bot } from '@/lib/api';
import { SkBox, StatsSkeleton } from '@/components/Skeleton';

interface Analytics {
  days: number;
  conversations: number;
  visitor_messages: number;
  bot_replies: number;
  answer_rate: number | null;
  avg_latency_ms: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  open_unanswered: number;
  knowledge_items: number;
  daily: { date: string; messages: number; unanswered: number }[];
}

export function Overview({ bot, goTo }: { bot: Bot; goTo: (t: any) => void }) {
  const [days, setDays] = useState(30);
  const [a, setA] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setA(null);
    api<Analytics>(`/bots/${bot.id}/analytics?days=${days}`).then(setA).catch((e) => setError(e.message));
  }, [bot.id, days]);

  const steps = [
    { done: (a?.knowledge_items ?? 0) > 0, label: 'Add company information, products, FAQs or documents', tab: 'knowledge' },
    { done: !!bot.chat_key_hint, label: 'Add your AI API key', tab: 'ai' },
    { done: !!bot.appearance?.greeting, label: 'Customise the chatbot appearance', tab: 'appearance' },
    { done: (a?.conversations ?? 0) > 0, label: 'Install the script on your website', tab: 'install' },
  ];
  const max = Math.max(1, ...(a?.daily.map((d) => d.messages) ?? [1]));

  return (
    <div className="stack">
      {error && <div className="alert error">{error}</div>}

      {a && steps.some((s) => !s.done) && (
        <div className="card">
          <h2>Setup checklist</h2>
          {steps.map((s, i) => (
            <div key={i} className="row" style={{ padding: '6px 0' }}>
              <span>{s.done ? '✅' : '⬜'}</span>
              <span style={{ flex: 1 }}>{s.label}</span>
              {!s.done && <button className="btn sm" onClick={() => goTo(s.tab)}>Go</button>}
            </div>
          ))}
        </div>
      )}

      <div className="row between">
        <h2 style={{ margin: 0 }}>Usage & performance</h2>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 160 }}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      {!a && !error && (
        <>
          <StatsSkeleton />
          <div className="card"><SkBox height={14} width={160} /><SkBox height={120} style={{ marginTop: 14 }} /></div>
        </>
      )}
      {a && (
        <>
          <div className="grid grid-4">
            <Stat label="Conversations" value={a.conversations} />
            <Stat label="Visitor messages" value={a.visitor_messages} />
            <Stat label="Answer rate" value={a.answer_rate === null ? '—' : `${Math.round(a.answer_rate * 100)}%`} />
            <Stat label="Avg. response time" value={a.avg_latency_ms === null ? '—' : `${(a.avg_latency_ms / 1000).toFixed(1)}s`} />
            <Stat label="Open unanswered" value={a.open_unanswered} onClick={() => goTo('unanswered')} />
            <Stat label="Knowledge items" value={a.knowledge_items} onClick={() => goTo('knowledge')} />
            <Stat label="Input tokens" value={a.prompt_tokens.toLocaleString()} />
            <Stat label="Output tokens" value={a.completion_tokens.toLocaleString()} />
          </div>
          <div className="card">
            <h3>Bot replies per day</h3>
            <div className="bars" title="Replies per day">
              {a.daily.map((d) => (
                <div key={d.date} style={{ height: `${(d.messages / max) * 100}%` }} title={`${d.date}: ${d.messages} replies, ${d.unanswered} unanswered`} />
              ))}
            </div>
            <div className="row between muted small" style={{ marginTop: 6 }}>
              <span>{a.daily[0]?.date}</span>
              <span>{a.daily[a.daily.length - 1]?.date}</span>
            </div>
          </div>
        </>
      )}
      <DeleteBot bot={bot} />
    </div>
  );
}

/** Permanently deletes the chatbot: knowledge, uploaded files, conversations. Owner only. */
function DeleteBot({ bot }: { bot: Bot }) {
  const router = useRouter();
  const [confirmName, setConfirmName] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/bots/${bot.id}`, { method: 'DELETE' });
      router.replace('/');
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="card danger-zone" style={{ marginTop: 24 }}>
      <h2>Delete chatbot</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Permanently removes this chatbot, its knowledge, uploaded documents, conversations and install script. Websites using its script stop showing it. This can't be undone.
      </p>
      {error && <div className="alert error">{error}</div>}
      {!open ? (
        <button className="btn danger" onClick={() => setOpen(true)}>Delete this chatbot…</button>
      ) : (
        <>
          <div className="field">
            <label>Type <b>{bot.name}</b> to confirm</label>
            <input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoFocus />
          </div>
          <div className="row">
            <button className="btn primary" disabled={busy || confirmName !== bot.name} onClick={remove}>
              {busy ? 'Deleting…' : 'Delete permanently'}
            </button>
            <button className="btn" onClick={() => { setOpen(false); setConfirmName(''); }}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, onClick }: { label: string; value: React.ReactNode; onClick?: () => void }) {
  return (
    <div className={`card ${onClick ? 'link' : ''}`} onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <div className="muted small">{label}</div>
      <div className="stat">{value}</div>
    </div>
  );
}
