'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, Bot } from '@/lib/api';
import { supabase } from '@/lib/supabase';

/** Product mark: a speech bubble with a darker wedge, white on the black sidebar. */
export function Mark({ dark = false }: { dark?: boolean }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <path d="M18 22H82V66H46L28 82V66H18Z" fill={dark ? '#000' : '#fff'} />
      <path d="M18 22H82L18 66Z" fill="#5c5c5c" />
    </svg>
  );
}

const icons = {
  bots: <svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="9" rx="2" /><path d="M5.5 7.5h0M10.5 7.5h0M8 1.5V3" /></svg>,
  bot: <svg viewBox="0 0 16 16"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" /></svg>,
  plus: <svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" /></svg>,
};

/**
 * Sidebar + content. Pages that already load the bot list pass it in (so the
 * sidebar updates when they create one); others let the shell fetch it.
 */
export function Shell({ email, bots: given, children }: { email?: string; bots?: Bot[] | null; children: React.ReactNode }) {
  const path = usePathname();
  const [fetched, setFetched] = useState<Bot[] | null>(null);
  const bots = given ?? fetched;

  useEffect(() => {
    if (given !== undefined) return;
    (async () => {
      try {
        const me = await api<{ workspaces: { id: string }[] }>('/me');
        if (me.workspaces[0]) setFetched(await api<Bot[]>(`/workspaces/${me.workspaces[0].id}/bots`));
      } catch { /* the page shows its own errors */ }
    })();
  }, [given]);

  return (
    <div className="app">
      <nav className="sidebar" aria-label="Main">
        <Link href="/" className="brand"><Mark /> AI Chatbot</Link>
        <div className="sb-scroll">
          <div className="sb-label">Library</div>
          <Link href="/" className={`tab-item ${path === '/' ? 'active' : ''}`}>
            {icons.bots}<span className="name">Chatbots</span>{bots && <span className="count">{bots.length}</span>}
          </Link>
          <Link href="/#new" className="tab-item">{icons.plus}<span className="name">New chatbot</span></Link>
          {bots === null && (
            <div aria-busy="true" aria-label="Loading">
              {[75, 55].map((w, i) => <div key={i} className="sk-dark" style={{ width: `${w}%`, height: 12, margin: '14px 8px' }} />)}
            </div>
          )}
          {bots && bots.length > 0 && <div className="sb-label">Your chatbots</div>}
          {bots?.map((b) => (
            <Link key={b.id} href={`/bots/${b.id}`} className={`tab-item ${path === `/bots/${b.id}` ? 'active' : ''}`} title={b.name}>
              {icons.bot}<span className="name">{b.name}</span>
            </Link>
          ))}
        </div>
        <div className="sb-foot">
          {email && <div className="email" title={email}>{email}</div>}
          <button onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </nav>
      <main className="page">{children}</main>
    </div>
  );
}
