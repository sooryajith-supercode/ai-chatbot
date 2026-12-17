'use client';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, Bot } from '@/lib/api';
import { useRequireAuth } from '@/lib/useAuth';
import { Shell } from '@/components/Shell';
import { PageSkeleton, SkBox, Skeleton } from '@/components/Skeleton';
import { Overview } from '@/components/tabs/Overview';
import { Knowledge } from '@/components/tabs/Knowledge';
import { AiSettings } from '@/components/tabs/AiSettings';
import { Appearance } from '@/components/tabs/Appearance';
import { Install } from '@/components/tabs/Install';
import { Conversations } from '@/components/tabs/Conversations';
import { Unanswered } from '@/components/tabs/Unanswered';
import { Playground } from '@/components/tabs/Playground';

const TABS = [
  ['overview', 'Overview'],
  ['knowledge', 'Knowledge'],
  ['ai', 'AI settings'],
  ['appearance', 'Appearance'],
  ['playground', 'Test chat'],
  ['install', 'Install'],
  ['conversations', 'Conversations'],
  ['unanswered', 'Unanswered'],
] as const;
type Tab = (typeof TABS)[number][0];

function BotPageInner() {
  const { session, ready } = useRequireAuth();
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const tab = (search.get('tab') as Tab) || 'overview';
  const [bot, setBot] = useState<Bot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try { setBot(await api<Bot>(`/bots/${id}`)); } catch (e: any) { setError(e.message); }
  }, [id]);

  useEffect(() => { if (ready) reload(); }, [ready, reload]);

  if (!ready) return <PageSkeleton />;

  const go = (t: Tab) => router.replace(`/bots/${id}?tab=${t}`);

  return (
    <Shell email={session?.user.email}>
        <header className="viewhead">
          <Link href="/" className="crumb">← Chatbots</Link>
          {bot && (
            <div className="row between">
              <div style={{ minWidth: 0 }}>
                <h1>{bot.name}</h1>
                <div className="muted small">{bot.website_url || 'No website set'}</div>
              </div>
              <span className={`badge ${bot.is_active ? 'ready' : 'off'}`}>{bot.is_active ? 'Active' : 'Paused'}</span>
            </div>
          )}
          {!bot && !error && (
            <div aria-busy="true" aria-label="Loading"><SkBox height={24} width={180} /><SkBox height={12} width={240} style={{ marginTop: 10 }} /></div>
          )}
        </header>
        {error && <div className="alert error" style={{ marginTop: 12 }}>{error}</div>}
        {!bot && !error && (
          <>
            <div className="tabs" style={{ gap: 20, padding: '12px 4px' }}>{[70, 76, 70, 80, 66, 50].map((w, i) => <SkBox key={i} width={w} />)}</div>
            <div className="card"><Skeleton rows={3} /></div>
          </>
        )}
        {bot && (
          <>
            <div className="tabs">
              {TABS.map(([key, label]) => (
                <button key={key} className={`tab ${tab === key ? 'active' : ''}`} onClick={() => go(key)}>{label}</button>
              ))}
            </div>
            {tab === 'overview' && <Overview bot={bot} goTo={go} />}
            {tab === 'knowledge' && <Knowledge bot={bot} />}
            {tab === 'ai' && <AiSettings bot={bot} onSaved={setBot} />}
            {tab === 'appearance' && <Appearance bot={bot} onSaved={setBot} />}
            {tab === 'playground' && <Playground bot={bot} />}
            {tab === 'install' && <Install bot={bot} onSaved={setBot} />}
            {tab === 'conversations' && <Conversations bot={bot} />}
            {tab === 'unanswered' && <Unanswered bot={bot} />}
          </>
        )}
    </Shell>
  );
}

export default function BotPage() {
  return (
    <Suspense fallback={null}>
      <BotPageInner />
    </Suspense>
  );
}
