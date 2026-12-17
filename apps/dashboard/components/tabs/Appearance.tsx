'use client';
import { useState } from 'react';
import { api, Bot, json } from '@/lib/api';

export function Appearance({ bot, onSaved }: { bot: Bot; onSaved: (b: Bot) => void }) {
  const a = bot.appearance ?? {};
  const [title, setTitle] = useState(a.title ?? bot.name);
  const [subtitle, setSubtitle] = useState(a.subtitle ?? '');
  const [greeting, setGreeting] = useState(a.greeting ?? '');
  const [placeholder, setPlaceholder] = useState(a.placeholder ?? 'Type your message…');
  const [color, setColor] = useState(a.primaryColor ?? '#4f46e5');
  const [position, setPosition] = useState<'left' | 'right'>(a.position ?? 'right');
  const [launcherText, setLauncherText] = useState(a.launcherText ?? '');
  const [suggested, setSuggested] = useState((a.suggestedQuestions ?? []).join('\n'));
  const [voice, setVoice] = useState(a.voice !== false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: string; text: string } | null>(null);

  const suggestions = suggested.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 5);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const updated = await api<Bot>(`/bots/${bot.id}`, {
        method: 'PATCH',
        body: json({ appearance: { title, subtitle, greeting, placeholder, primaryColor: color, position, launcherText, suggestedQuestions: suggestions, voice } }),
      });
      onSaved(updated);
      setMsg({ type: 'success', text: 'Saved. Changes appear on your site within a minute.' });
    } catch (e: any) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <form className="card" onSubmit={save}>
        <h2>Chat window</h2>
        {msg && <div className={`alert ${msg.type}`}>{msg.text}</div>}
        <div className="field"><label>Title</label><input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="field"><label>Subtitle</label><input value={subtitle} maxLength={100} onChange={(e) => setSubtitle(e.target.value)} placeholder="Typically replies instantly" /></div>
        <div className="field"><label>Greeting message</label><textarea rows={3} value={greeting} maxLength={500} onChange={(e) => setGreeting(e.target.value)} /></div>
        <div className="field"><label>Input placeholder</label><input value={placeholder} maxLength={100} onChange={(e) => setPlaceholder(e.target.value)} /></div>
        <div className="row">
          <div className="field"><label>Brand colour</label><input type="color" value={color} onChange={(e) => setColor(e.target.value)} /></div>
          <div className="field" style={{ flex: 1 }}>
            <label>Position</label>
            <select value={position} onChange={(e) => setPosition(e.target.value as 'left' | 'right')}>
              <option value="right">Bottom right</option>
              <option value="left">Bottom left</option>
            </select>
          </div>
        </div>
        <div className="field"><label>Launcher label (optional)</label><input value={launcherText} maxLength={30} onChange={(e) => setLauncherText(e.target.value)} placeholder="Chat with us" /></div>
        <div className="field">
          <label>Suggested questions (one per line, max 5)</label>
          <textarea rows={4} value={suggested} onChange={(e) => setSuggested(e.target.value)} placeholder={'What are your prices?\nDo you offer support?'} />
        </div>
        <label className="toggle">
          <span>
            <span className="toggle-title">Voice</span>
            <span className="sub">A Listen button on each answer, a speaker toggle that reads every answer aloud, and a mic to ask by voice. Uses the visitor&apos;s browser: no extra cost.</span>
          </span>
          <input type="checkbox" className="switch" role="switch" checked={voice} onChange={(e) => setVoice(e.target.checked)} />
        </label>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save appearance'}</button>
      </form>

      <div className="card">
        <h2>Preview</h2>
        <div style={{ border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden', maxWidth: 360, marginLeft: position === 'right' ? 'auto' : 0 }}>
          <div style={{ background: color, color: '#fff', padding: '14px 16px' }}>
            <div style={{ fontWeight: 600 }}>{title || bot.name}</div>
            {subtitle && <div style={{ fontSize: 12, opacity: 0.85 }}>{subtitle}</div>}
          </div>
          <div style={{ background: '#f9fafb', padding: 14, minHeight: 180, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {greeting && <div className="bubble assistant">{greeting}</div>}
            <div className="bubble" style={{ alignSelf: 'flex-end', background: color, color: '#fff' }}>Hi! What do you offer?</div>
            <div className="row" style={{ gap: 6 }}>
              {suggestions.map((s) => (
                <span key={s} style={{ border: `1px solid ${color}`, color, borderRadius: 999, padding: '4px 10px', fontSize: 12, background: '#fff' }}>{s}</span>
              ))}
            </div>
          </div>
          <div style={{ padding: 10, borderTop: '1px solid var(--border)', color: 'var(--muted)', fontSize: 13 }}>{placeholder}</div>
        </div>
        <div className="row" style={{ justifyContent: position === 'right' ? 'flex-end' : 'flex-start', marginTop: 12 }}>
          <div style={{ background: color, color: '#fff', borderRadius: 28, height: 52, minWidth: 52, padding: '0 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 }}>
            💬 {launcherText}
          </div>
        </div>
      </div>
    </div>
  );
}
