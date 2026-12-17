'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, Bot, json } from '@/lib/api';
import { useRequireAuth } from '@/lib/useAuth';
import { Shell } from '@/components/Shell';
import { PageSkeleton, Skeleton } from '@/components/Skeleton';

interface Workspace { id: string; name: string; role: string }

export default function Home() {
  const { session, ready } = useRequireAuth();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [apiUrl, setApiUrl] = useState('');
  const [sitemapUrl, setSitemapUrl] = useState('');
  const [llmsUrl, setLlmsUrl] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!ready) return;
    (async () => {
      try {
        const me = await api<{ workspaces: Workspace[] }>('/me');
        let ws = me.workspaces[0];
        if (!ws) ws = { ...(await api('/workspaces', { method: 'POST', body: json({ name: 'My Workspace' }) })), role: 'owner' };
        setWorkspace(ws);
        setBots(await api<Bot[]>(`/workspaces/${ws.id}/bots`));
      } catch (e: any) {
        setError(e.message);
      }
    })();
  }, [ready]);

  async function createBot(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace) return;
    setCreating(true);
    setError(null);
    try {
      // Any combination: backend API for dynamic content + sitemap/llms.txt for static pages.
      const sources = [
        { type: 'api', url: apiUrl.trim() },
        { type: 'sitemap', url: sitemapUrl.trim() },
        { type: 'llms_txt', url: llmsUrl.trim() },
      ].filter((s) => s.url);
      const bot = await api<Bot>(`/workspaces/${workspace.id}/bots`, {
        method: 'POST',
        body: json({ name, website_url: url, sources }),
      });
      setBots((b) => [...(b ?? []), bot]);
      setName('');
      setUrl('');
      setApiUrl('');
      setSitemapUrl('');
      setLlmsUrl('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCreating(false);
    }
  }

  if (!ready) return <PageSkeleton />;

  return (
    <Shell email={session?.user.email} bots={bots}>
        <header className="viewhead">
          <h1>Chatbots</h1>
          <p className="lede">One chatbot per website. Each has its own knowledge, AI settings and install script.</p>
        </header>
        {error && <div className="alert error">{error}</div>}

        {bots === null && !error && <div className="botlist" style={{ padding: '0 16px' }}><Skeleton rows={2} /></div>}
        {bots && bots.length > 0 && (
          <div className="botlist">
            {bots.map((b) => (
              <Link key={b.id} href={`/bots/${b.id}`} className="botrow">
                <strong>{b.name}</strong>
                <span className={`badge ${b.is_active ? 'ready' : 'off'}`}>{b.is_active ? 'Active' : 'Paused'}</span>
                <span className="meta">
                  {b.website_url || 'No website set'}
                  {' · '}
                  {b.chat_key_hint ? `${b.chat_provider} · ${b.effective_chat_model}` : <b style={{ color: 'var(--ink)' }}>AI key not set</b>}
                </span>
              </Link>
            ))}
          </div>
        )}
        {bots && bots.length === 0 && <div className="note">No chatbots yet. Create the first one below.</div>}

        <div className="group-label" id="new">New chatbot</div>
        <div className="grid">
          <form className="card" onSubmit={createBot} style={{ maxWidth: 640 }}>
            <h2>Register a website</h2>
            <div className="field">
              <label>Chatbot name</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Support" />
            </div>
            <div className="field">
              <label>Website URL</label>
              <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.acme.com" />
              <div className="hint">The chatbot will only respond on this domain (you can add more later).</div>
            </div>
            <h3 style={{ marginTop: 6 }}>Content sources</h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              Fill in whichever apply: an API for content that comes from your backend, and sitemap.xml / llms.txt for static pages. You can use all three.
            </p>
            <div className="field">
              <label>API endpoint <span className="muted small">(dynamic content)</span></label>
              <input type="url" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://api.acme.com/v1/products" />
              <div className="hint">Returns your content as JSON. Auth headers and more endpoints can be added later under Knowledge → Website sources.</div>
            </div>
            <div className="field">
              <label>sitemap.xml URL <span className="muted small">(static pages)</span></label>
              <input type="url" value={sitemapUrl} onChange={(e) => setSitemapUrl(e.target.value)}
                placeholder={url ? `${url.replace(/\/$/, '')}/sitemap.xml` : 'https://www.acme.com/sitemap.xml'} />
            </div>
            <div className="field">
              <label>llms.txt URL <span className="muted small">(static pages)</span></label>
              <input type="url" value={llmsUrl} onChange={(e) => setLlmsUrl(e.target.value)}
                placeholder={url ? `${url.replace(/\/$/, '')}/llms.txt` : 'https://www.acme.com/llms.txt'} />
              <div className="hint">All are optional. Content is read once you add your AI key in AI settings.</div>
            </div>
            <button className="btn primary" disabled={creating}>{creating ? 'Creating…' : 'Create chatbot'}</button>
          </form>
        </div>
    </Shell>
  );
}
