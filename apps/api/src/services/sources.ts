import { decodeEntities, htmlTitle, htmlToText } from '../lib/extract.js';
import { fetchUrl } from '../lib/fetchUrl.js';

export const SOURCE_TYPES = ['api', 'sitemap', 'llms_txt'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** One retrievable unit (a page, an API record) that is chunked on its own. */
export interface Section {
  title: string;
  url?: string;
  text: string;
}

export interface SourceResult {
  sections: Section[];
  stats: Record<string, number | string>;
}

export interface SourceInput {
  type: SourceType;
  url: string;
  metadata: Record<string, unknown>;
  headers: Record<string, string>;
}

const MAX_TOTAL_CHARS = 3_000_000;
const PAGE_CONCURRENCY = 5;

const num = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : def;
};

export async function loadSource(src: SourceInput): Promise<SourceResult> {
  switch (src.type) {
    case 'api': return loadApi(src);
    case 'sitemap': return loadSitemap(src);
    case 'llms_txt': return loadLlmsTxt(src);
  }
}

// ---------------------------------------------------------------------
// Pages (shared by sitemap + llms.txt)
// ---------------------------------------------------------------------
async function fetchPage(url: string, headers: Record<string, string>): Promise<Section | null> {
  const res = await fetchUrl(url, { headers, accept: 'text/html,text/markdown,text/plain;q=0.9,*/*;q=0.5', maxBytes: 5 * 1024 * 1024 });
  const isHtml = res.contentType.includes('html') || /^\s*<(!doctype html|html)/i.test(res.text.slice(0, 200));
  if (!isHtml && !/^(text\/|application\/(json|xml|markdown))/.test(res.contentType) && res.contentType) return null; // images, PDFs, ...
  const text = isHtml ? htmlToText(res.text) : res.text.trim();
  if (text.length < 40) return null;
  const title = (isHtml ? htmlTitle(res.text) : res.text.match(/^#\s+(.+)$/m)?.[1]?.trim()) || new URL(res.url).pathname;
  return { title, url: res.url, text };
}

async function fetchPages(urls: string[], headers: Record<string, string>) {
  const sections: Section[] = [];
  const failures: string[] = [];
  let total = 0;
  let next = 0;
  async function worker() {
    while (next < urls.length && total < MAX_TOTAL_CHARS) {
      const url = urls[next++];
      try {
        const s = await fetchPage(url, headers);
        if (s) { sections.push(s); total += s.text.length; }
      } catch (e) {
        failures.push(`${url}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  await Promise.all(Array.from({ length: PAGE_CONCURRENCY }, worker));
  // Keep the sitemap's order so chunk indexes are stable between syncs.
  const order = new Map(urls.map((u, i) => [u, i]));
  sections.sort((a, b) => (order.get(a.url!) ?? 0) - (order.get(b.url!) ?? 0));
  return { sections, failures };
}

// ---------------------------------------------------------------------
// sitemap.xml (and sitemap indexes, .xml.gz)
// ---------------------------------------------------------------------
export function parseSitemap(xml: string): { pages: string[]; sitemaps: string[] } {
  const locs = (block: string) =>
    [...block.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([\s\S]*?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]).trim()).filter(Boolean);
  const sitemaps = [...xml.matchAll(/<sitemap>([\s\S]*?)<\/sitemap>/gi)].flatMap((m) => locs(m[1]));
  const pages = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)].flatMap((m) => locs(m[1]));
  return { pages, sitemaps };
}

async function loadSitemap(src: SourceInput): Promise<SourceResult> {
  const maxPages = num(src.metadata.max_pages, 100, 1, 500);
  const prefix = typeof src.metadata.path_prefix === 'string' ? src.metadata.path_prefix.trim() : '';
  const pages: string[] = [];
  const seen = new Set<string>();
  const queue = [src.url];
  let sitemapsRead = 0;

  while (queue.length && sitemapsRead < 50 && pages.length < maxPages) {
    const res = await fetchUrl(queue.shift()!, { headers: src.headers, accept: 'application/xml,text/xml,*/*' });
    sitemapsRead++;
    const parsed = parseSitemap(res.text);
    if (sitemapsRead === 1 && !parsed.pages.length && !parsed.sitemaps.length) throw new Error('No <url> or <sitemap> entries found. Is this a sitemap.xml?');
    queue.push(...parsed.sitemaps);
    for (const p of parsed.pages) {
      const key = p.replace(/#.*$/, '');
      if (seen.has(key)) continue;
      if (prefix && !new URL(key).pathname.startsWith(prefix)) continue;
      seen.add(key);
      pages.push(key);
      if (pages.length >= maxPages) break;
    }
  }
  if (!pages.length) throw new Error(prefix ? `No pages in the sitemap start with ${prefix}` : 'The sitemap lists no pages');

  const { sections, failures } = await fetchPages(pages, src.headers);
  if (!sections.length) throw new Error(`None of the ${pages.length} pages could be read. First error: ${failures[0] ?? 'pages had no text'}`);
  return {
    sections,
    stats: { pages_listed: pages.length, pages_indexed: sections.length, pages_failed: failures.length, ...(failures[0] ? { first_error: failures[0].slice(0, 300) } : {}) },
  };
}

// ---------------------------------------------------------------------
// llms.txt: the file itself, plus the same-site pages it links to
// ---------------------------------------------------------------------
export function llmsTxtLinks(markdown: string, base: string): string[] {
  const origin = new URL(base).origin;
  const out = new Set<string>();
  for (const m of markdown.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    try {
      const u = new URL(m[1], base);
      u.hash = '';
      if (u.origin === origin && u.toString() !== base) out.add(u.toString());
    } catch { /* not a URL */ }
  }
  return [...out];
}

/**
 * llms.txt links usually point at markdown copies ("/services.md"); by convention the
 * page people open lives at the same URL without ".md". Same-site links only.
 */
export function publicPageUrl(url: string, origin: string): string {
  try {
    const u = new URL(url);
    if (u.origin !== origin || !/\.md$/i.test(u.pathname)) return url;
    u.pathname = u.pathname.replace(/\.md$/i, '').replace(/\/index\.html$/i, '/') || '/';
    return u.toString();
  } catch {
    return url;
  }
}

/** Rewrites the markdown links in an llms.txt body to the public page URLs. */
export function llmsTxtPublicLinks(markdown: string, base: string): string {
  const origin = new URL(base).origin;
  return markdown.replace(/\]\(\s*<?([^)\s>]+)>?/g, (m, href) => {
    try { return m.replace(href, publicPageUrl(new URL(href, base).toString(), origin)); } catch { return m; }
  });
}

async function loadLlmsTxt(src: SourceInput): Promise<SourceResult> {
  const res = await fetchUrl(src.url, { headers: src.headers, accept: 'text/plain,text/markdown,*/*' });
  if (res.contentType.includes('html') || /^\s*<(!doctype|html)/i.test(res.text.slice(0, 200))) {
    throw new Error('That URL returned an HTML page, not an llms.txt file.');
  }
  const own: Section = { title: res.text.match(/^#\s+(.+)$/m)?.[1]?.trim() || 'llms.txt', url: res.url, text: llmsTxtPublicLinks(res.text.trim(), res.url) };
  if (!own.text) throw new Error('llms.txt is empty');

  const isFull = /llms-full\.txt$/i.test(new URL(res.url).pathname);
  const follow = src.metadata.follow_links === undefined ? !isFull : Boolean(src.metadata.follow_links);
  if (!follow) return { sections: [own], stats: { pages_indexed: 1 } };

  const links = llmsTxtLinks(res.text, res.url).slice(0, num(src.metadata.max_pages, 50, 0, 300));
  const { sections, failures } = await fetchPages(links, src.headers);
  // Read the clean .md copy, but cite the page people actually open.
  const origin = new URL(res.url).origin;
  for (const sec of sections) if (sec.url) sec.url = publicPageUrl(sec.url, origin);
  return {
    sections: [own, ...sections],
    stats: { links_found: links.length, pages_indexed: sections.length + 1, pages_failed: failures.length, ...(failures[0] ? { first_error: failures[0].slice(0, 300) } : {}) },
  };
}

// ---------------------------------------------------------------------
// API endpoint (JSON or text)
// ---------------------------------------------------------------------
/** "data.items" / "results[0].products" → value at that path. */
export function getPath(value: unknown, path: string): unknown {
  if (!path) return value;
  let cur: any = value;
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

const humanKey = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();

// Housekeeping fields (WordPress REST, SEO plugins, HAL links) that add noise, not knowledge.
const SKIP_KEYS = new Set([
  'guid', 'yoast_head', 'yoast_head_json', 'class_list', 'ping_status', 'comment_status', 'template',
  'format', 'sticky', 'featured_media', 'menu_order', 'parent', 'author', 'meta', 'protected', 'links', 'date_gmt', 'modified_gmt',
  // Raw WP_Post objects embedded by ACF relationship / post-object fields
  'ID', 'post_author', 'post_date_gmt', 'post_modified_gmt', 'post_password', 'post_status', 'to_ping', 'pinged',
  'post_content_filtered', 'post_parent', 'post_mime_type', 'comment_count', 'filter',
]);
const looksHtml = (v: string) => /<\/?[a-z][\s\S]*?>|&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(v);

/**
 * Collapses wrappers that carry one meaningful value:
 *  - WordPress { rendered: "..." } → the text
 *  - media/attachment objects (ACF images, WP media: url + mime type, sizes, dimensions...)
 *    → their human label (caption, alt, title), so "UPL-Logo" survives but file metadata doesn't.
 */
function unwrap(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o);
    if ('rendered' in o && keys.every((k) => ['rendered', 'protected', 'raw'].includes(k))) return o.rendered;
    const isMedia = ('mime_type' in o || 'mime-type' in o || 'filename' in o) && ('url' in o || 'source_url' in o || 'sizes' in o);
    if (isMedia) {
      for (const k of ['caption', 'alt', 'alt_text', 'title', 'description']) {
        let v = unwrap(o[k]);
        if (typeof v === 'string' && looksHtml(v)) v = htmlToText(v);
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return undefined;
    }
  }
  return value;
}

/** Flattens JSON into "key: value" lines an LLM can read. */
export function jsonToText(value: unknown, prefix = '', depth = 0): string[] {
  value = unwrap(value);
  if (value === null || value === undefined || value === '') return [];
  if (typeof value === 'string' && looksHtml(value)) {
    const text = htmlToText(value);
    if (!text) return [];
    return [prefix ? (text.includes('\n') ? `${prefix}:\n${text}` : `${prefix}: ${text}`) : text];
  }
  if (typeof value !== 'object') return [prefix ? `${prefix}: ${value}` : String(value)];
  if (depth > 6) return [`${prefix}: ${JSON.stringify(value).slice(0, 500)}`];
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== 'object')) {
      const list = value.filter((v) => v !== null && v !== '').join(', ');
      return list ? [prefix ? `${prefix}: ${list}` : list] : [];
    }
    return value.flatMap((v, i) => jsonToText(v, prefix ? `${prefix} ${i + 1}` : `Item ${i + 1}`, depth + 1));
  }
  return Object.entries(value)
    .filter(([k]) => !k.startsWith('_') && !SKIP_KEYS.has(k))
    .flatMap(([k, v]) => jsonToText(v, prefix ? `${prefix} › ${humanKey(k)}` : humanKey(k), depth + 1));
}

const TITLE_KEYS = ['title', 'name', 'question', 'heading', 'label', 'slug', 'sku', 'id'];
function recordTitle(rec: unknown, fallback: string): string {
  if (rec && typeof rec === 'object' && !Array.isArray(rec)) {
    for (const k of TITLE_KEYS) {
      let v = unwrap((rec as Record<string, unknown>)[k]);
      if (typeof v === 'string' && looksHtml(v)) v = htmlToText(v);
      if ((typeof v === 'string' && v.trim()) || typeof v === 'number') return String(v).slice(0, 200);
    }
  }
  return fallback;
}

/** Picks the records out of a JSON response: explicit path, else the first big array. */
function findRecords(json: unknown, path: string): unknown[] | null {
  const picked = getPath(json, path);
  if (path) {
    if (picked === undefined) throw new Error(`Path "${path}" was not found in the response`);
    return Array.isArray(picked) ? picked : [picked];
  }
  if (Array.isArray(json)) return json;
  if (json && typeof json === 'object') {
    for (const key of ['data', 'items', 'results', 'records', 'products', 'services', 'faqs', 'posts', 'pages', 'entries']) {
      const v = (json as any)[key];
      if (Array.isArray(v) && v.length) return v;
    }
  }
  return null;
}

async function loadApi(src: SourceInput): Promise<SourceResult> {
  const method = src.metadata.method === 'POST' ? 'POST' : 'GET';
  const body = method === 'POST' && typeof src.metadata.body === 'string' && src.metadata.body.trim() ? src.metadata.body : undefined;
  const res = await fetchUrl(src.url, { method, body, headers: src.headers, accept: 'application/json, text/plain;q=0.8, */*;q=0.5' });

  let json: unknown;
  const looksJson = res.contentType.includes('json') || /^\s*[[{]/.test(res.text);
  if (looksJson) {
    try { json = JSON.parse(res.text); } catch { if (res.contentType.includes('json')) throw new Error('Endpoint returned invalid JSON'); }
  }

  if (json === undefined) {
    const isHtml = res.contentType.includes('html');
    const text = isHtml ? htmlToText(res.text) : res.text.trim();
    if (!text) throw new Error('Endpoint returned an empty response');
    return { sections: [{ title: (isHtml && htmlTitle(res.text)) || src.url, url: src.url, text }], stats: { format: isHtml ? 'html' : 'text' } };
  }

  const path = typeof src.metadata.items_path === 'string' ? src.metadata.items_path.trim() : '';
  const records = findRecords(json, path);
  if (!records) {
    const text = jsonToText(json).join('\n');
    if (!text) throw new Error('Endpoint returned no data');
    return { sections: [{ title: src.url, url: src.url, text }], stats: { format: 'json', records: 1 } };
  }

  const sections: Section[] = [];
  let total = 0;
  for (const [i, rec] of records.slice(0, 5000).entries()) {
    const text = jsonToText(rec).join('\n');
    if (!text) continue;
    sections.push({ title: recordTitle(rec, `Record ${i + 1}`), text });
    total += text.length;
    if (total > MAX_TOTAL_CHARS) break;
  }
  if (!sections.length) throw new Error('The records in the response were empty');
  return { sections, stats: { format: 'json', records: sections.length, records_in_response: records.length } };
}
