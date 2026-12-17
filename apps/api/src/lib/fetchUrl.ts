import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import { env } from '../env.js';

const USER_AGENT = 'AIChatbotIndexer/0.1 (+knowledge base sync)';
const MAX_REDIRECTS = 5;

export interface FetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  accept?: string;
  maxBytes?: number;
  timeoutMs?: number;
}

export interface FetchResult {
  url: string;          // final URL after redirects
  status: number;
  contentType: string;
  buffer: Buffer;
  text: string;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||   // CGNAT
      (a === 169 && b === 254) ||             // link-local / cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateIp(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

/** Rejects non-http(s) URLs and, unless allowed, hosts that resolve to private networks. */
export async function assertFetchableUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`Invalid URL: ${raw}`); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`Only http(s) URLs are supported: ${raw}`);
  if (url.username || url.password) throw new Error('URLs with embedded credentials are not allowed; use headers instead.');
  if (env.ALLOW_PRIVATE_SOURCE_URLS) return url;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (addrs.length === 0) throw new Error(`Could not resolve host ${host}`);
  if (addrs.some(isPrivateIp)) throw new Error(`${host} points to a private network address, which is not allowed.`);
  return url;
}

async function readLimited(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`Response larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

/**
 * Fetches a URL for indexing: size- and time-limited, redirects re-checked
 * against the private-network rule, gzip files (sitemap.xml.gz) unpacked.
 */
export async function fetchUrl(raw: string, opts: FetchOptions = {}): Promise<FetchResult> {
  const maxBytes = opts.maxBytes ?? 10 * 1024 * 1024;
  let current = raw;
  let method = opts.method ?? 'GET';
  let body = opts.body;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertFetchableUrl(current);
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: opts.accept ?? '*/*', ...(opts.headers ?? {}) };
    if (body !== undefined && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';

    const res = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    }).catch((e: Error) => {
      throw new Error(`Could not reach ${url.host}: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`);
    });

    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, url).toString();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) { method = 'GET'; body = undefined; }
      continue;
    }
    if (!res.ok) throw new Error(`${url.toString()} returned HTTP ${res.status}`);

    let buffer = await readLimited(res, maxBytes);
    if (buffer[0] === 0x1f && buffer[1] === 0x8b) buffer = zlib.gunzipSync(buffer, { maxOutputLength: maxBytes * 4 });
    return {
      url: url.toString(),
      status: res.status,
      contentType: (res.headers.get('content-type') ?? '').toLowerCase(),
      buffer,
      text: buffer.toString('utf8'),
    };
  }
  throw new Error(`Too many redirects for ${raw}`);
}
