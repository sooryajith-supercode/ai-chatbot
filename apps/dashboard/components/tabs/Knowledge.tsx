'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/Skeleton';
import { api, Bot, json, KnowledgeItem, KnowledgeType, SOURCE_TYPES, SourceType } from '@/lib/api';
import { SOURCE_LABEL, SourceForm } from './SourceForm';

type Section = Exclude<KnowledgeType, SourceType> | 'sources';

const SECTIONS: { key: Section; label: string; help: string }[] = [
  { key: 'sources', label: 'Website sources', help: 'Let the assistant read your site directly: an API endpoint on your backend, or sitemap.xml / llms.txt for static sites. Use "Sync now" after your content changes.' },
  { key: 'company_info', label: 'Company info', help: 'About the business: who you are, contact details, opening hours, locations, policies.' },
  { key: 'product', label: 'Products', help: 'Each product with its description, price and link.' },
  { key: 'service', label: 'Services', help: 'Each service you offer, what it includes and pricing.' },
  { key: 'faq', label: 'FAQs', help: 'Common questions and their exact answers.' },
  { key: 'document', label: 'Documents', help: 'Upload PDFs, Word (.docx), text, Markdown, CSV or HTML files.' },
  { key: 'text', label: 'Other notes', help: 'Anything else the assistant should know.' },
];

const STATUS_LABEL = { pending: 'Queued', processing: 'Processing', ready: 'Ready', error: 'Error' };
const isSource = (i: KnowledgeItem) => (SOURCE_TYPES as string[]).includes(i.type);

function syncSummary(i: KnowledgeItem): string | null {
  const s = i.metadata?.last_sync;
  if (!s) return null;
  const parts: string[] = [];
  if (s.records !== undefined) parts.push(`${s.records} record${s.records === 1 ? '' : 's'}`);
  if (s.pages_indexed !== undefined) parts.push(`${s.pages_indexed} page${s.pages_indexed === 1 ? '' : 's'}`);
  if (s.pages_failed) parts.push(`${s.pages_failed} failed`);
  if (i.last_synced_at) parts.push(`synced ${new Date(i.last_synced_at).toLocaleString()}`);
  return parts.join(' · ');
}

export function Knowledge({ bot }: { bot: Bot }) {
  const [section, setSection] = useState<Section>('sources');
  const [items, setItems] = useState<KnowledgeItem[] | null>(null);
  const [editing, setEditing] = useState<KnowledgeItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setItems(await api<KnowledgeItem[]>(`/bots/${bot.id}/knowledge?type=${section === 'sources' ? SOURCE_TYPES.join(',') : section}`)); }
    catch (e: any) { setError(e.message); }
  }, [bot.id, section]);

  useEffect(() => { setEditing(null); setItems(null); load(); }, [load]);

  // Poll while anything is still being indexed.
  useEffect(() => {
    if (!items?.some((i) => i.status === 'pending' || i.status === 'processing')) return;
    const t = setTimeout(load, 2500);
    return () => clearTimeout(t);
  }, [items, load]);

  async function remove(item: KnowledgeItem) {
    if (!confirm(`Delete "${item.title}"? The chatbot will no longer use it.`)) return;
    await api(`/knowledge/${item.id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    load();
  }

  async function reindex(item: KnowledgeItem) {
    await api(`/knowledge/${item.id}/reindex`, { method: 'POST' }).catch((e) => setError(e.message));
    load();
  }

  const meta = SECTIONS.find((s) => s.key === section)!;

  return (
    <div>
      {!bot.chat_key_hint && !bot.embedding_key_hint && (
        <div className="alert info">Add your AI API key in <b>AI settings</b> first — it is needed to index knowledge.</div>
      )}
      <div className="subnav">
        {SECTIONS.map((s) => (
          <button key={s.key} className={`pill ${section === s.key ? 'active' : ''}`} onClick={() => setSection(s.key)}>{s.label}</button>
        ))}
      </div>
      <p className="muted">{meta.help}</p>
      {error && <div className="alert error">{error}</div>}

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          {section === 'sources'
            ? <SourceForm key={editing?.id ?? 'new'} botId={bot.id} item={editing} onDone={() => { setEditing(null); load(); }} onError={setError} />
            : section === 'document'
            ? <DocumentUpload botId={bot.id} onDone={load} onError={setError} />
            : <ItemForm key={editing?.id ?? section} botId={bot.id} type={section} item={editing} onDone={() => { setEditing(null); load(); }} onError={setError} />}
          {section === 'faq' && !editing && <BulkFaq botId={bot.id} onDone={load} onError={setError} />}
        </div>

        <div className="card">
          {items === null ? (
            <>{error ? <p className="muted">Couldn't load this list.</p> : <Skeleton />}</>
          ) : (
            <h3>{items.length} item{items.length === 1 ? '' : 's'}</h3>
          )}
          {items?.length === 0 && <p className="muted">Nothing here yet.</p>}
          {items?.map((i) => (
            <div key={i.id} className="list-row">
              <div className="row between">
                <strong style={{ flex: 1 }}>{i.title}</strong>
                {isSource(i) && <span className="badge">{SOURCE_LABEL[i.type as SourceType]}</span>}
                <span className={`badge ${i.status}`}>{STATUS_LABEL[i.status]}</span>
              </div>
              {i.source_url && <a className="small" href={i.source_url} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>{i.source_url}</a>}
              {isSource(i) && syncSummary(i) && <div className="muted small">{syncSummary(i)}</div>}
              {i.metadata?.price && <div className="small">Price: {String(i.metadata.price)}</div>}
              {i.content && !isSource(i) && <div className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{i.content.slice(0, 160)}{i.content.length > 160 ? '…' : ''}</div>}
              {i.error && i.status === 'error' && i.chunk_count > 0 && (
                <div className="stale-text">
                  Last sync failed. The chatbot is still answering from the previously synced content ({i.chunk_count} chunks).
                </div>
              )}
              {i.error && <ErrorText text={i.error} />}
              <div className="row" style={{ marginTop: 6 }}>
                {i.type !== 'document' && <button className="btn sm" onClick={() => setEditing(i)}>Edit</button>}
                <button className="btn sm" onClick={() => reindex(i)}>{isSource(i) ? 'Sync now' : 'Re-index'}</button>
                <button className="btn sm danger" onClick={() => remove(i)}>Delete</button>
                <span className="muted small">{i.chunk_count} chunk{i.chunk_count === 1 ? '' : 's'}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Long provider errors (quota messages run to several lines) collapse to their first sentence. */
function ErrorText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const short = text.length > 160 ? text.slice(0, text.search(/[.:](\s|$)/) + 1 || 160) : text;
  const quota = /\b429\b|quota|rate.?limit/i.test(text);
  return (
    <div className="err-text">
      {open || short === text ? text : short}{' '}
      {short !== text && <a href="#" onClick={(e) => { e.preventDefault(); setOpen(!open); }}>{open ? 'less' : 'details'}</a>}
      {quota && !open && <div className="muted">AI provider rate limit. Unchanged content is reused on the next sync, so retrying later uses little quota.</div>}
    </div>
  );
}

function ItemForm({ botId, type, item, onDone, onError }: {
  botId: string; type: Exclude<Section, 'document' | 'sources'>; item: KnowledgeItem | null; onDone: () => void; onError: (e: string) => void;
}) {
  const [title, setTitle] = useState(item?.title ?? '');
  const [content, setContent] = useState(item?.content ?? '');
  const [price, setPrice] = useState(String(item?.metadata?.price ?? ''));
  const [url, setUrl] = useState(String(item?.metadata?.url ?? ''));
  const [category, setCategory] = useState(String(item?.metadata?.category ?? ''));
  const [busy, setBusy] = useState(false);
  const isOffer = type === 'product' || type === 'service';

  const labels = {
    company_info: ['Topic', 'e.g. About us, Contact details, Opening hours, Return policy', 'Details'],
    product: ['Product name', '', 'Description, features, specifications'],
    service: ['Service name', '', 'What is included, duration, who it is for'],
    faq: ['Question', 'e.g. Do you ship internationally?', 'Answer'],
    text: ['Title', '', 'Content'],
  }[type];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const metadata: Record<string, string> = {};
    if (isOffer) {
      if (price) metadata.price = price;
      if (url) metadata.url = url;
      if (category) metadata.category = category;
    }
    try {
      if (item) await api(`/knowledge/${item.id}`, { method: 'PATCH', body: json({ title, content, metadata }) });
      else await api(`/bots/${botId}/knowledge`, { method: 'POST', body: json({ type, title, content, metadata }) });
      setTitle(''); setContent(''); setPrice(''); setUrl(''); setCategory('');
      onDone();
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h3>{item ? 'Edit' : 'Add'}</h3>
      <div className="field">
        <label>{labels[0]}</label>
        <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder={labels[1]} />
      </div>
      {isOffer && (
        <div className="grid grid-2" style={{ gap: 10 }}>
          <div className="field"><label>Price</label><input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="₹1,999 / month" /></div>
          <div className="field"><label>Category</label><input value={category} onChange={(e) => setCategory(e.target.value)} /></div>
        </div>
      )}
      {isOffer && <div className="field"><label>Link</label><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></div>}
      <div className="field">
        <label>{labels[2]}</label>
        <textarea required={type === 'faq'} rows={type === 'company_info' || type === 'text' ? 8 : 5} value={content} onChange={(e) => setContent(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : item ? 'Save changes' : 'Add'}</button>
        {item && <button type="button" className="btn" onClick={onDone}>Cancel</button>}
      </div>
    </form>
  );
}

function DocumentUpload({ botId, onDone, onError }: { botId: string; onDone: () => void; onError: (e: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    const files = Array.from(ref.current?.files ?? []);
    if (!files.length) return;
    setBusy(true);
    for (const f of files) {
      const fd = new FormData();
      fd.append('file', f);
      try { await api(`/bots/${botId}/documents`, { method: 'POST', body: fd }); }
      catch (err: any) { onError(`${f.name}: ${err.message}`); }
    }
    if (ref.current) ref.current.value = '';
    setBusy(false);
    onDone();
  }

  return (
    <form onSubmit={upload}>
      <h3>Upload documents</h3>
      <div className="field">
        <input ref={ref} type="file" multiple accept=".pdf,.docx,.txt,.md,.csv,.html,.htm,.json" />
        <div className="hint">Max 20 MB each. Scanned (image-only) PDFs can't be read yet.</div>
      </div>
      <button className="btn primary" disabled={busy}>{busy ? 'Uploading…' : 'Upload'}</button>
    </form>
  );
}

function BulkFaq({ botId, onDone, onError }: { botId: string; onDone: () => void; onError: (e: string) => void }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Format: "Q: …" line followed by "A: …" (answer may span lines). */
  function parse() {
    const faqs: { question: string; answer: string }[] = [];
    let cur: { question: string; answer: string } | null = null;
    for (const line of text.split('\n')) {
      const q = line.match(/^\s*Q[:.]\s*(.+)/i);
      const a = line.match(/^\s*A[:.]\s*(.*)/i);
      if (q) { if (cur?.answer) faqs.push(cur); cur = { question: q[1].trim(), answer: '' }; }
      else if (a && cur) cur.answer = a[1].trim();
      else if (cur && cur.answer && line.trim()) cur.answer += '\n' + line.trim();
    }
    if (cur?.answer) faqs.push(cur);
    return faqs;
  }

  async function submit() {
    const faqs = parse();
    if (!faqs.length) return onError('No FAQs found. Use "Q: question" then "A: answer" lines.');
    setBusy(true);
    try {
      await api(`/bots/${botId}/knowledge/faqs/bulk`, { method: 'POST', body: json({ faqs }) });
      setText(''); setOpen(false); onDone();
    } catch (e: any) { onError(e.message); } finally { setBusy(false); }
  }

  if (!open) return <button className="btn sm" style={{ marginTop: 14 }} onClick={() => setOpen(true)}>Bulk import FAQs…</button>;
  return (
    <div style={{ marginTop: 18 }}>
      <h3>Bulk import</h3>
      <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Q: Do you deliver on weekends?\nA: Yes, Saturday deliveries are available in metro cities.\n\nQ: How do I return an item?\nA: …'} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Importing…' : `Import ${parse().length} FAQs`}</button>
        <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}
