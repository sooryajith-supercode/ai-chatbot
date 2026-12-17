'use client';
import { useState } from 'react';
import { api, json, KnowledgeItem, SourceType } from '@/lib/api';

export const SOURCE_LABEL: Record<SourceType, string> = { api: 'API endpoint', sitemap: 'Sitemap', llms_txt: 'llms.txt' };

const SOURCE_HELP: Record<SourceType, { placeholder: string; hint: string }> = {
  api: {
    placeholder: 'https://api.acme.com/v1/products',
    hint: 'For dynamic sites: an endpoint on your backend that returns JSON (or text). Each record becomes searchable knowledge.',
  },
  sitemap: {
    placeholder: 'https://www.acme.com/sitemap.xml',
    hint: 'For static sites: every page listed in the sitemap is fetched and read. Sitemap indexes and .xml.gz work too.',
  },
  llms_txt: {
    placeholder: 'https://www.acme.com/llms.txt',
    hint: 'The llms.txt file and the pages on your site it links to. An llms-full.txt is read as-is.',
  },
};

/** "Name: value" per line ↔ headers object */
function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

export function SourceForm({ botId, item, onDone, onError }: {
  botId: string; item: KnowledgeItem | null; onDone: () => void; onError: (e: string) => void;
}) {
  const m = item?.metadata ?? {};
  const [type, setType] = useState<SourceType>((item?.type as SourceType) ?? 'api');
  const [url, setUrl] = useState(item?.source_url ?? '');
  const [title, setTitle] = useState(item?.title ?? '');
  const [method, setMethod] = useState<'GET' | 'POST'>(m.method === 'POST' ? 'POST' : 'GET');
  const [body, setBody] = useState(String(m.body ?? ''));
  const [itemsPath, setItemsPath] = useState(String(m.items_path ?? ''));
  const [maxPages, setMaxPages] = useState(String(m.max_pages ?? (type === 'llms_txt' ? 50 : 100)));
  const [pathPrefix, setPathPrefix] = useState(String(m.path_prefix ?? ''));
  const [followLinks, setFollowLinks] = useState(m.follow_links === undefined ? true : Boolean(m.follow_links));
  const [headers, setHeaders] = useState('');
  const [clearHeaders, setClearHeaders] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const payload: Record<string, unknown> = { url: url.trim(), title: title.trim() };
    if (type === 'api') Object.assign(payload, { method, body: method === 'POST' ? body : '', items_path: itemsPath.trim() });
    if (type === 'sitemap') Object.assign(payload, { max_pages: Number(maxPages) || 100, path_prefix: pathPrefix.trim() });
    if (type === 'llms_txt') Object.assign(payload, { max_pages: Number(maxPages) || 0, follow_links: followLinks });
    if (clearHeaders) payload.headers = null;
    else if (headers.trim()) payload.headers = parseHeaders(headers);
    try {
      if (item) await api(`/sources/${item.id}`, { method: 'PATCH', body: json(payload) });
      else await api(`/bots/${botId}/sources`, { method: 'POST', body: json({ ...payload, type }) });
      setUrl(''); setTitle(''); setBody(''); setItemsPath(''); setPathPrefix(''); setHeaders(''); setClearHeaders(false);
      onDone();
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h3>{item ? `Edit ${SOURCE_LABEL[type]}` : 'Add a website source'}</h3>
      {!item && (
        <div className="subnav">
          {(Object.keys(SOURCE_LABEL) as SourceType[]).map((t) => (
            <button type="button" key={t} className={`pill ${type === t ? 'active' : ''}`}
              onClick={() => { setType(t); setMaxPages(t === 'llms_txt' ? '50' : '100'); }}>{SOURCE_LABEL[t]}</button>
          ))}
        </div>
      )}
      <p className="muted small">{SOURCE_HELP[type].hint}</p>

      <div className="field">
        <label>{type === 'api' ? 'Endpoint URL' : `${SOURCE_LABEL[type]} URL`}</label>
        <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={SOURCE_HELP[type].placeholder} />
      </div>
      <div className="field">
        <label>Name <span className="muted small">(optional)</span></label>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={type === 'api' ? 'Product catalogue' : 'Main website'} />
      </div>

      {type === 'api' && (
        <>
          <div className="grid grid-2" style={{ gap: 10 }}>
            <div className="field">
              <label>Method</label>
              <select value={method} onChange={(e) => setMethod(e.target.value as 'GET' | 'POST')}>
                <option>GET</option><option>POST</option>
              </select>
            </div>
            <div className="field">
              <label>Records path <span className="muted small">(optional)</span></label>
              <input value={itemsPath} onChange={(e) => setItemsPath(e.target.value)} placeholder="data.products" />
            </div>
          </div>
          <div className="hint" style={{ marginTop: -8, marginBottom: 14 }}>Where the list of records sits in the JSON. Left empty, the first list (data, items, results…) is used.</div>
          {method === 'POST' && (
            <div className="field">
              <label>Request body (JSON)</label>
              <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder='{"limit": 500}' />
            </div>
          )}
        </>
      )}

      {type === 'sitemap' && (
        <div className="grid grid-2" style={{ gap: 10 }}>
          <div className="field"><label>Max pages</label><input type="number" min={1} max={500} value={maxPages} onChange={(e) => setMaxPages(e.target.value)} /></div>
          <div className="field"><label>Only paths starting with</label><input value={pathPrefix} onChange={(e) => setPathPrefix(e.target.value)} placeholder="/docs" /></div>
        </div>
      )}

      {type === 'llms_txt' && (
        <div className="grid grid-2" style={{ gap: 10, alignItems: 'end' }}>
          <div className="field">
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={followLinks} onChange={(e) => setFollowLinks(e.target.checked)} /> Also read linked pages
            </label>
          </div>
          {followLinks && <div className="field"><label>Max linked pages</label><input type="number" min={0} max={300} value={maxPages} onChange={(e) => setMaxPages(e.target.value)} /></div>}
        </div>
      )}

      <div className="field">
        <label>Request headers <span className="muted small">(optional, stored encrypted)</span></label>
        <textarea rows={2} value={headers} disabled={clearHeaders} onChange={(e) => setHeaders(e.target.value)}
          placeholder={item?.has_headers ? 'Saved headers are hidden. Type new ones to replace them.' : 'Authorization: Bearer YOUR_TOKEN'} />
        {item?.has_headers && (
          <label className="row small" style={{ gap: 6, fontWeight: 400, marginTop: 6 }}>
            <input type="checkbox" checked={clearHeaders} onChange={(e) => setClearHeaders(e.target.checked)} /> Remove saved headers
          </label>
        )}
      </div>

      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : item ? 'Save & sync' : 'Add & sync'}</button>
        {item && <button type="button" className="btn" onClick={onDone}>Cancel</button>}
      </div>
    </form>
  );
}
